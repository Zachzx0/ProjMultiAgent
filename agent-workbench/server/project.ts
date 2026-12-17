import { createHash, randomUUID } from 'node:crypto';
import {
    closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync,
    unlinkSync, writeFileSync
} from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';
import type { AppliedFile, Execution, ProjectChange } from '../shared/contracts.js';
import { Problem } from './problem.js';

const maxBytes = 8 * 1024 * 1024;
const batchBytes = 32 * 1024 * 1024;
const maxChanges = 256;
const reserved = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
const protectedName = /^(?:\.git|\.agent-cli|\.ssh|\.env(?:\..*)?)$/i;

interface Replacement {
    start: number;

    end: number;

    change: ProjectChange;
}

interface FilePlan {
    path: string;

    original: string;

    digest: string;

    mode: number;

    edits: Replacement[];

    output: string;

    bDelete: boolean;

    bDestination: boolean;

    destination?: FilePlan;
}

interface DraftRevision {
    base: FilePlan;

    creation: ProjectChange;
}

function projectProblem(error: unknown): Problem {

    let problem = new Problem(409, '项目文件访问失败，请检查目录、文件占用和权限。');

    if (error instanceof Problem) {
        problem = error;
    }

    return problem;
}

function checkSegment(name: string): void {

    if (/^$|[<>:"|?*\x00-\x1f]|[. ]$|~\d/i.test(name)) {
        throw new Problem(400, '项目路径含有非法名称或别名。');
    }

    if (reserved.test(name)) {
        throw new Problem(400, '项目路径包含保留设备名。');
    }

    if (protectedName.test(name)) {
        throw new Problem(400, '禁止修改受保护的项目路径。');
    }
}

function checkLocation(path: string, savedRoot: string): void {

    const saved = resolve(savedRoot).toUpperCase();
    const location = path.toUpperCase();

    if (    location === saved
        ||  location.startsWith(saved + sep)) {
        throw new Problem(400, '禁止将工作台存储目录作为修改目标。');
    }

    const stat = lstatSync(path, { throwIfNoEntry: false });

    if (stat !== undefined) {
        if (stat.isSymbolicLink()) {
            throw new Problem(400, '项目路径不能包含链接或目录联接。');
        }

        if (realpathSync.native(path).toUpperCase() !== location) {
            throw new Problem(400, '项目路径不能包含重定向或别名。');
        }
    }
}

export function projectDirectory(value: unknown, savedRoot: string): string {

    if (typeof value !== 'string') {
        throw new Problem(400, '请选择本机项目目录。');
    }

    const absolute = process.platform === 'win32' ? /^[a-z]:[\\/]/i : /^\/(?!\/)/;

    if (!absolute.test(value)) {
        throw new Problem(400, '请选择本机项目的绝对路径。');
    }

    const root = parse(value).root;
    let path = resolve(root);

    try {
        for (const name of value.slice(root.length).split(/[\\/]+/)) {
            if (name !== '') {
                checkSegment(name);
                path = join(path, name);
                checkLocation(path, savedRoot);

                if (!lstatSync(path).isDirectory()) {
                    throw new Problem(400, '请选择已有的项目目录。');
                }
            }
        }

        if (path === resolve(root)) {
            throw new Problem(400, '项目目录不能是磁盘根目录。');
        }
    } catch (error) {
        throw projectProblem(error);
    }

    return path;
}

function targetPath(root: string, relative: string, savedRoot: string): string {

    if (relative.length > 512) {
        throw new Problem(400, '文件路径过长或编码无效。');
    }

    let path = root;

    for (const part of relative.split(/[\\/]/)) {
        checkSegment(part);
        path = join(path, part);
        checkLocation(path, savedRoot);
    }

    return path;
}

function digest(text: string): string {

    return createHash('sha256').update(text).digest('hex');
}

function readPlan(path: string): FilePlan {

    const stat = lstatSync(path, { throwIfNoEntry: false });
    const plan: FilePlan = {
        path, original: '', digest: '', mode: 0o644, edits: [], output: '', bDelete: false, bDestination: false
    };

    if (stat !== undefined) {
        if (!stat.isFile()) {
            throw new Problem(400, '仅允许修改普通文件。');
        }

        if (stat.nlink !== 1) {
            throw new Problem(400, '禁止修改硬链接文件。');
        }

        if (stat.size > maxBytes) {
            throw new Problem(400, '项目文件不能超过 8 MiB。');
        }

        const bytes = readFileSync(path);
        const text = bytes.toString('utf8');

        if (    text.includes('\0')
            ||  !bytes.equals(Buffer.from(text))) {
            throw new Problem(400, '仅允许修改 UTF-8 文本。');
        }

        plan.original = text;
        plan.digest = digest(text);
        plan.mode = stat.mode & 0o777;
    }

    return plan;
}

function readChange(value: unknown): ProjectChange {

    if (    typeof value !== 'object'
        ||  value === null) {
        throw new Problem(400, '文件改动格式错误。');
    }

    const fields = value as Record<string, unknown>;

    const { path, before = '', after = '', operation = 'edit', destination } = value as ProjectChange;

    if (!['edit', 'rename', 'delete'].includes(operation)) {
        throw new Problem(400, '文件操作类型无效。');
    }

    const keys = ['path', 'before', 'after'];

    if (operation === 'rename') {
        keys.push('destination');
    } else if (destination !== undefined) {
        throw new Problem(400, '仅重命名允许指定目标路径。');
    }

    for (const key of keys) {
        const field = fields[key];

        if (operation !== 'edit') {
            if (    key === 'before'
                ||  key === 'after') {
                if (field === undefined) {
                    continue;
                }
            }
        }

        if (typeof field !== 'string') {
            throw new Problem(400, '文件改动字段必须是字符串。');
        }

        if (    !field.isWellFormed()
            ||  field.includes('\0')) {
            throw new Problem(400, '文件改动含有无效字符。');
        }

        if (Buffer.byteLength(field) > maxBytes) {
            throw new Problem(400, '单项改动过大。');
        }
    }

    const change: ProjectChange = { path: path.replaceAll('\\', '/'), before, after, digest: '' };

    if (operation !== 'edit') {
        change.operation = operation;
    }

    if (destination !== undefined) {
        change.destination = destination.replaceAll('\\', '/');
    }

    return change;
}

function needsDraft(file: FilePlan, change: ProjectChange): boolean {

    let bNeeded = false;

    if (change.operation === undefined) {
        if (file.digest === '') {
            bNeeded = change.before !== '';
        }
    }

    return bNeeded;
}

// 只把上轮未写入的新文件当作局部替换的原文。实际写入仍以磁盘上的“文件不存在”为基线。
function draftPlan(file: FilePlan, path: string, previous: ProjectChange[]): FilePlan {

    const key = path.toUpperCase();
    const sources: ProjectChange[] = [];

    for (const item of previous) {
        if (item.path.replaceAll('\\', '/').toUpperCase() === key) {
            sources.push(item);
        }
    }

    if (!sources.length) {
        throw new Problem(409, `磁盘上没有“${path}”。新建文件请将 before 留空，在 after 提交全文。`);
    }

    if (sources.length > 1) {
        throw new Problem(409, `“${path}”有多个候选版本，无法确定修改依据，请核对原文。`);
    }

    const [source] = sources;
    const candidate = readChange(source);

    if (candidate.path !== path) {
        throw new Problem(409, `“${path}”与候选路径的大小写不一致。`);
    }

    if (candidate.operation !== undefined) {
        throw new Problem(409, `“${path}”的候选是删除或重命名，不能作为新文件修改。`);
    }

    if (    source.digest !== ''
        ||  candidate.before !== '') {
        throw new Problem(409, `“${path}”原本是已有文件，请核对磁盘版本。`);
    }

    const version = digest(candidate.after);

    if (source.outputDigest !== version) {
        throw new Problem(409, `“${path}”的候选版本校验失败，请重新提交完整新文件。`);
    }

    return { ...file, original: candidate.after, digest: version, edits: [] };
}

function registerEdit(plan: FilePlan, change: ProjectChange, bDraft = false): void {

    if (change.before === '') {
        if (bDraft) {
            throw new Problem(400, `“${change.path}”已提交候选局部修改，不能同时提交完整新文件。`);
        }

        if (plan.digest !== '') {
            throw new Problem(409, `磁盘上已有“${change.path}”，请在 before 提供能唯一定位的原文。`);
        }
    } else if (plan.digest === '') {
        throw new Problem(400, `“${change.path}”已提交完整新文件，不能同时提交候选局部修改。`);
    }

    if (    plan.original.includes('\r\n')
        &&  !/(?<!\r)\n/.test(plan.original)) {
        change.before = change.before.replace(/\r?\n/g, '\r\n');
        change.after = change.after.replace(/\r?\n/g, '\r\n');
    }

    const start = plan.original.indexOf(change.before);

    if (    start < 0
        ||  start !== plan.original.lastIndexOf(change.before)) {
        const location = bDraft ? '上轮候选' : '磁盘文件';
        const reason = start < 0 ? '找不到 before 原文' : 'before 原文出现多次';
        throw new Problem(409, `${location}“${change.path}”中${reason}，请提供能唯一定位的原文。`);
    }

    const end = start + change.before.length;

    for (const edit of plan.edits) {
        if (    start < edit.end
            &&  end > edit.start) {
            throw new Problem(400, `“${change.path}”中的修改范围重叠。`);
        }

        if (plan.digest === '') {
            throw new Problem(400, `“${change.path}”不能重复创建。`);
        }
    }

    if (change.before === change.after) {
        throw new Problem(400, '文件改动不能为空。');
    }

    plan.edits.push({ start, end, change });
    change.digest = plan.digest;
}

function compareOffsets(left: Replacement, right: Replacement): number {

    return left.start - right.start;
}

function renderPlan(plan: FilePlan): void {

    let offset = 0;
    const pieces: string[] = [];

    for (const edit of plan.edits.sort(compareOffsets)) {
        pieces.push(plan.original.slice(offset, edit.start), edit.change.after);
        offset = edit.end;
    }

    pieces.push(plan.original.slice(offset));
    plan.output = pieces.join('');

    if (plan.output === plan.original) {
        throw new Problem(400, '文件改动没有产生变化。');
    }

    if (Buffer.byteLength(plan.output) > maxBytes) {
        throw new Problem(400, '修改后的文件不能超过 8 MiB。');
    }

    const outputDigest = digest(plan.output);

    for (const edit of plan.edits) {
        edit.change.outputDigest = outputDigest;
    }
}

function reserveFile(files: Map<string, FilePlan>, path: string): FilePlan {

    const key = path.toUpperCase();

    for (const other of files.keys()) {
        if (    other === key
            ||  other.startsWith(key + sep)
            ||  key.startsWith(other + sep)) {
            throw new Problem(400, '文件与目录路径冲突。');
        }
    }

    const plan = readPlan(path);
    files.set(key, plan);

    return plan;
}

function registerRemoval(plan: FilePlan, change: ProjectChange, item: ProjectChange): void {

    if (plan.digest === '') {
        throw new Problem(409, '删除或重命名需要已有文件。');
    }

    if (item.before !== undefined) {
        if (item.before !== plan.original) {
            throw new Problem(409, '原文件内容已变化，请重新生成改动。');
        }
    }

    const bRename = change.operation === 'rename';
    const output = bRename ? plan.original : '';

    if (item.after !== undefined) {
        if (item.after !== output) {
            throw new Problem(400, '删除或重命名不能同时修改文件。');
        }
    }

    plan.bDelete = true;
    change.before = plan.original;
    change.after = output;
    change.digest = plan.digest;
    change.outputDigest = bRename ? plan.digest : '';
}

function checkBatchSize(bytes: number): void {

    if (bytes > batchBytes) {
        throw new Problem(400, '每批原文件和输出文件分别不能超过 32 MiB。');
    }
}

function planChanges(
    root: string, input: unknown, savedRoot: string, changes: ProjectChange[], previous: ProjectChange[] = []
): FilePlan[] {

    if (!Array.isArray(input)) {
        throw new Problem(400, '需要文件改动列表。');
    }

    if (    input.length < 1
        ||  input.length > maxChanges) {
        throw new Problem(400, '每批需要 1 至 256 项文件改动。');
    }

    const files = new Map<string, FilePlan>();
    const revisions = new Map<FilePlan, DraftRevision>();
    let originalBytes = 0;
    let replacementBytes = 0;

    for (const item of input) {
        const change = readChange(item);
        const path = targetPath(root, change.path, savedRoot);
        let plan = files.get(path.toUpperCase());

        if (plan === undefined) {
            plan = reserveFile(files, path);

            if (needsDraft(plan, change)) {
                const base = draftPlan(plan, change.path, previous);
                const creation = { path: change.path, before: '', after: base.original, digest: '' };
                registerEdit(plan, creation);
                revisions.set(plan, { base, creation });
                changes.push(creation);
                originalBytes += Buffer.byteLength(base.original);
            } else {
                originalBytes += Buffer.byteLength(plan.original);
            }

            checkBatchSize(originalBytes);
        } else {
            if (plan.path !== path) {
                throw new Problem(400, '文件路径大小写不一致。');
            }

            if (    plan.bDelete
                ||  plan.bDestination
                ||  change.operation !== undefined) {
                throw new Problem(400, '删除或重命名路径与其他改动冲突。');
            }
        }

        if (change.operation === undefined) {
            const revision = revisions.get(plan);

            if (revision) {
                registerEdit(revision.base, change, true);
            } else {
                registerEdit(plan, change);
                changes.push(change);
            }
        } else {
            registerRemoval(plan, change, item);
            changes.push(change);

            if (change.destination !== undefined) {
                const target = reserveFile(files, targetPath(root, change.destination, savedRoot));

                if (target.digest !== '') {
                    throw new Problem(409, '重命名目标已存在。');
                }

                target.bDestination = true;
                target.mode = plan.mode;
                target.output = plan.original;
                plan.destination = target;
            }
        }

        replacementBytes += Buffer.byteLength(change.after);
        checkBatchSize(replacementBytes);
    }

    const plans = Array.from(files.values());
    let outputBytes = 0;

    for (const plan of plans) {
        const revision = revisions.get(plan);

        if (revision) {
            renderPlan(revision.base);
            revision.creation.after = revision.base.output;
        }

        if (plan.edits.length > 0) {
            renderPlan(plan);
        }

        outputBytes += Buffer.byteLength(plan.output);
        checkBatchSize(outputBytes);
    }

    return plans;
}

export function prepareChanges(
    directory: string, input: unknown, savedRoot: string, previous: ProjectChange[] = []
): ProjectChange[] {

    const root = projectDirectory(directory, savedRoot);
    const changes: ProjectChange[] = [];

    try {
        planChanges(root, input, savedRoot, changes, previous);
    } catch (error) {
        throw projectProblem(error);
    }

    return changes;
}

export function alreadyApplied(directory: string, changes: ProjectChange[], savedRoot: string): boolean {

    const root = projectDirectory(directory, savedRoot);
    let bApplied = changes.length > 0;

    if (changes.length > maxChanges) {
        throw new Problem(400, '每批最多 256 项文件改动。');
    }

    const files = new Map<string, string>();

    try {
        for (const item of changes) {
            const change = readChange(item);
            let path = targetPath(root, change.path, savedRoot);

            if (change.destination !== undefined) {
                if (readPlan(path).digest !== '') {
                    bApplied = false;
                }

                path = targetPath(root, change.destination, savedRoot);
            }

            let actual = files.get(path);

            if (actual === undefined) {
                actual = readPlan(path).digest;
                files.set(path, actual);
            }

            if (actual !== item.outputDigest) {
                bApplied = false;
            }

            if ((actual === '') !== (change.operation === 'delete')) {
                bApplied = false;
            }
        }
    } catch (error) {
        throw projectProblem(error);
    }

    return bApplied;
}

function recordFile(files: Map<string, AppliedFile>, path: string, original: string, current: string): void {

    path = path.replaceAll('\\', '/');
    const key = path.toUpperCase();
    const prior = files.get(key);

    if (prior) {
        prior.current = current;
    } else {
        files.set(key, { path, original, current });
    }
}

export function checkRepairPaths(state: Execution): void {

    const names = new Map<string, string>();

    for (const item of state.appliedFiles ?? []) {
        names.set(item.path.toUpperCase(), item.path);
    }

    for (const change of state.changes) {
        for (const path of [change.path, change.destination]) {
            if (path) {
                const normalized = path.replaceAll('\\', '/');
                const original = names.get(normalized.toUpperCase());

                if (original !== undefined) {
                    if (original !== normalized) {
                        throw new Problem(409, '修复路径与已写入路径的大小写不一致，请重新生成改动。');
                    }
                }
            }
        }
    }
}

// 每轮只提交本次增量给复审。单独保留各路径的初始版本与最后落盘版本，供恢复和 Git 使用。
export function recordWrites(state: Execution): void {

    const files = new Map<string, AppliedFile>();

    for (const prior of state.appliedFiles ?? []) {
        files.set(prior.path.toUpperCase(), prior);
    }

    for (const change of state.changes) {
        if (change.outputDigest === undefined) {
            throw new Problem(409, '缺少已复审的文件版本。');
        }

        if (change.destination !== undefined) {
            recordFile(files, change.path, change.digest, '');
            recordFile(files, change.destination, '', change.outputDigest);
        } else {
            recordFile(files, change.path, change.digest, change.outputDigest);
        }
    }

    state.appliedFiles = Array.from(files.values());
}

export function matchesWrites(state: Execution, savedRoot: string): boolean {

    let bMatches = true;

    if (state.appliedFiles) {
        const root = projectDirectory(state.directory, savedRoot);

        try {
            for (const file of state.appliedFiles) {
                const path = targetPath(root, file.path, savedRoot);

                if (readPlan(path).digest !== file.current) {
                    bMatches = false;
                    break;
                }
            }
        } catch (error) {
            throw projectProblem(error);
        }
    } else {
        bMatches = alreadyApplied(state.directory, state.changes, savedRoot);
    }

    return bMatches;
}

function ensureParents(root: string, plan: FilePlan, created: string[], savedRoot: string): void {

    let path = root;

    for (const part of plan.path.slice(root.length + 1).split(sep).slice(0, -1)) {
        path = join(path, part);

        if (lstatSync(path, { throwIfNoEntry: false }) === undefined) {
            projectDirectory(dirname(path), savedRoot);
            mkdirSync(path);
            created.push(path);
        }
    }
}

function verifyTarget(plan: FilePlan, expected: string, savedRoot: string): void {

    projectDirectory(dirname(plan.path), savedRoot);
    checkLocation(plan.path, savedRoot);

    if (readPlan(plan.path).digest !== expected) {
        throw new Problem(409, '项目文件已变化，请重新生成改动。');
    }
}

function replaceFile(plan: FilePlan, text: string, expected: string, savedRoot: string): void {

    const temporary = join(dirname(plan.path), '.workbench-' + randomUUID());
    const file = openSync(temporary, 'wx', plan.mode);
    let bTemporary = true;

    try {
        try {
            writeFileSync(file, text);
            fsyncSync(file);
        } finally {
            closeSync(file);
        }

        verifyTarget(plan, expected, savedRoot);

        if (expected === '') {
            linkSync(temporary, plan.path);
        } else {
            renameSync(temporary, plan.path);
            bTemporary = false;
        }
    } finally {
        if (bTemporary) {
            try {
                unlinkSync(temporary);
            } catch {
                // A cleanup error must not hide a completed write from the rollback list.
            }
        }
    }
}

function rollback(written: FilePlan[], created: string[], savedRoot: string): void {

    let bIncomplete = false;
    const retained = new Set<FilePlan>();

    for (const plan of written.reverse()) {
        if (retained.has(plan)) {
            continue;
        }

        try {
            const expected = plan.bDelete ? '' : digest(plan.output);
            verifyTarget(plan, expected, savedRoot);

            if (plan.digest === '') {
                unlinkSync(plan.path);
            } else {
                replaceFile(plan, plan.original, expected, savedRoot);
            }
        } catch {
            bIncomplete = true;

            // Keep the reviewed copy if a concurrent change prevents restoring its source.
            if (plan.destination !== undefined) {
                retained.add(plan.destination);
            }
        }
    }

    for (const path of created.reverse()) {
        try {
            projectDirectory(path, savedRoot);
            rmdirSync(path);
        } catch {
            bIncomplete = true;
        }
    }

    if (bIncomplete) {
        throw new Problem(409, '写入失败，部分文件或目录无法安全恢复，请检查项目。');
    }
}

function reviewedPlans(root: string, changes: ProjectChange[], savedRoot: string): FilePlan[] {

    const checked: ProjectChange[] = [];
    const plans = planChanges(root, changes, savedRoot, checked);

    for (const [index, change] of checked.entries()) {
        if (change.digest !== changes[index].digest) {
            throw new Problem(409, '复审期间项目文件已变化，请重新生成改动。');
        }

        const expected = changes[index].outputDigest;

        if (expected !== undefined) {
            if (change.outputDigest !== expected) {
                throw new Problem(409, '目标文件与复审版本不一致，请重新生成改动。');
            }
        }
    }

    return plans;
}

export function checkBaseline(directory: string, changes: ProjectChange[], savedRoot: string): void {

    const root = projectDirectory(directory, savedRoot);

    try {
        reviewedPlans(root, changes, savedRoot);
    } catch (error) {
        throw projectProblem(error);
    }
}

export function applyChanges(directory: string, changes: ProjectChange[], savedRoot: string): void {

    const root = projectDirectory(directory, savedRoot);
    const written: FilePlan[] = [];
    const created: string[] = [];

    try {
        const plans = reviewedPlans(root, changes, savedRoot);

        for (const plan of plans) {
            if (!plan.bDelete) {
                ensureParents(root, plan, created, savedRoot);
                verifyTarget(plan, plan.digest, savedRoot);
                replaceFile(plan, plan.output, plan.digest, savedRoot);
                written.push(plan);
            }
        }

        for (const plan of plans) {
            if (plan.bDelete) {
                if (plan.destination !== undefined) {
                    verifyTarget(plan.destination, plan.digest, savedRoot);
                }

                verifyTarget(plan, plan.digest, savedRoot);

                // Windows unlink can silently clear a read-only attribute.
                if ((lstatSync(plan.path).mode & 0o222) === 0) {
                    throw new Problem(409, '无法删除或重命名只读文件。');
                }

                unlinkSync(plan.path);
                written.push(plan);
            }
        }
    } catch (error) {
        rollback(written, created, savedRoot);
        throw projectProblem(error);
    }
}
