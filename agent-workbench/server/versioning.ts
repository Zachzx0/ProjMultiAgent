import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Execution, ProjectChange } from '../shared/contracts.js';
import { Problem } from './problem.js';
import { checkBaseline, matchesWrites, projectDirectory } from './project.js';

function gitExecutable(): string {

    const name = process.platform === 'win32' ? 'git.exe' : 'git';
    const search = process.env.PATH ?? '';
    let executable = '';

    for (const directory of search.split(delimiter)) {
        if (isAbsolute(directory)) {
            const candidate = join(directory, name);

            if (existsSync(candidate)) {
                executable = candidate;
                break;
            }
        }
    }

    if (executable === '') {
        throw new Problem(409, '未在系统路径中找到 Git。');
    }

    return executable;
}

function git(root: string, args: string[], index = '', bNoIndex = false): string {

    const env: NodeJS.ProcessEnv = {};

    for (const key of ['PATH', 'SystemRoot', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'APPDATA']) {
        env[key] = process.env[key];
    }

    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_NO_REPLACE_OBJECTS = '1';
    env.GIT_NO_LAZY_FETCH = '1';
    env.GIT_OPTIONAL_LOCKS = '0';

    if (index !== '') {
        env.GIT_INDEX_FILE = index;
    }

    const result = spawnSync(gitExecutable(), [
        '--no-pager', '--literal-pathspecs', '--git-dir=' + join(root, '.git'), '--work-tree=' + root,
        '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false',
        '-c', 'commit.gpgSign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0',
        '-c', 'submodule.recurse=false', '-c', 'log.showSignature=false', '-c', 'color.ui=false', ...args
    ], { cwd: root, env, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30000 });

    const expected = bNoIndex ? 1 : 0;

    if (result.status !== expected) {
        throw new Problem(409, '本地 Git 操作失败，请检查 Git 身份、忽略规则、仓库状态及差异大小。');
    }

    return result.stdout;
}

function repository(directory: string, savedRoot: string): string {

    const root = projectDirectory(directory, savedRoot);
    const metadata = join(root, '.git');
    const stat = lstatSync(metadata, { throwIfNoEntry: false });

    if (    stat === undefined
        ||  !stat.isDirectory()) {
        throw new Problem(409, '请选择普通 Git 仓库根目录。');
    }

    for (const name of ['HEAD', 'index', 'config', 'objects', 'refs', 'logs', 'info']) {
        const entry = lstatSync(join(metadata, name), { throwIfNoEntry: false });

        if (entry !== undefined) {
            if (entry.isSymbolicLink()) {
                throw new Problem(409, 'Git 元数据不能使用链接。');
            }
        }
    }

    for (const marker of ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply',
        'sequencer', 'BISECT_LOG', 'commondir', 'index.lock']) {
        if (existsSync(join(metadata, marker))) {
            throw new Problem(409, '仓库正在执行其他操作或使用共享元数据。');
        }
    }

    const keys = git(root, ['config', '--local', '--includes', '--name-only', '--list']);

    if (/^(?:core\.(?:worktree|sparsecheckout)|filter\.|merge\..*\.driver|extensions\.worktreeconfig)/im.test(keys)) {
        throw new Problem(409, '仓库包含不支持的工作区、过滤器或合并配置。');
    }

    git(root, ['symbolic-ref', '--quiet', 'HEAD']);

    return root;
}

function head(root: string): string {

    return git(root, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
}

function taskPaths(changes: ProjectChange[]): string[] {

    const paths = new Set<string>();

    for (const change of changes) {
        paths.add(change.path.replaceAll('\\', '/'));

        if (change.operation === 'rename') {
            if (change.destination === undefined) {
                throw new Problem(400, '缺少目标路径。');
            }

            paths.add(change.destination.replaceAll('\\', '/'));
        }
    }

    return Array.from(paths);
}

function checkPaths(root: string, paths: string[]): void {

    const attrs = git(root, ['check-attr', '-z', 'filter', 'merge', '--', ...paths]).split('\0');

    for (let i = 2; i < attrs.length; i += 3) {
        if (!['unspecified', 'unset', 'set'].includes(attrs[i])) {
            throw new Problem(409, '不支持带有自定义过滤器或合并驱动的任务文件。');
        }
    }

    const entries = git(root, ['ls-files', '-v', '-z', '--', ...paths]).split('\0');

    for (const entry of entries) {
        if (entry !== '') {
            if (    !entry.startsWith('H ')
                ||  !paths.includes(entry.slice(2))) {
                throw new Problem(409, '任务文件存在索引标记、冲突或路径不一致。');
            }
        }
    }
}

export function captureBaseline(directory: string, changes: ProjectChange[], savedRoot: string): string {

    let base = '';

    try {
        checkBaseline(directory, changes, savedRoot);
        const root = repository(directory, savedRoot);
        const paths = taskPaths(changes);
        const current = head(root);
        checkPaths(root, paths);

        const dirty = git(root, ['status', '--porcelain', '--no-renames', '--ignored', '-uall', '--', ...paths]);

        if (dirty === '') {
            base = current;
        }
    } catch {
        // File editing also works outside a repository.
    }

    return base;
}

export function prepareBaseline(state: Execution, savedRoot: string): void {

    if (state.appliedFiles === undefined) {
        if (state.gitBase === undefined) {
            state.gitBase = captureBaseline(state.directory, state.changes, savedRoot);
        }
    } else if (state.gitBase) {
        // 前几轮写过的文件已有本任务的未提交修改。只核对新路径能否加入同一基线。
        const known = new Set<string>();

        for (const file of state.appliedFiles) {
            known.add(file.path.toUpperCase());
        }

        const added = [];

        for (const path of taskPaths(state.changes)) {
            if (!known.has(path.toUpperCase())) {
                added.push(path);
            }
        }

        if (added.length) {
            try {
                checkBaseline(state.directory, state.changes, savedRoot);
                const root = repository(state.directory, savedRoot);
                checkPaths(root, added);
                const dirty = git(root, ['status', '--porcelain', '--no-renames', '--ignored', '-uall', '--', ...added]);

                if (dirty !== '') {
                    state.gitBase = '';
                } else if (head(root) !== state.gitBase) {
                    state.gitBase = '';
                }
            } catch {
                state.gitBase = '';
            }
        }
    }
}

function changedPaths(state: Execution): string[] {

    let paths: string[];

    if (state.appliedFiles) {
        paths = [];

        for (const file of state.appliedFiles) {
            if (file.original !== file.current) {
                paths.push(file.path);
            }
        }

        if (!paths.length) {
            throw new Problem(409, '本次任务没有保留文件差异。');
        }
    } else {
        paths = taskPaths(state.changes);
    }

    return paths;
}

function checkedRoot(state: Execution, savedRoot: string): string {

    if (!state.gitBase) {
        throw new Problem(409, '写入前没有可用的干净 Git 基线。');
    }

    if (state.revertId) {
        throw new Problem(409, '本次提交已回滚。');
    }

    if (!matchesWrites(state, savedRoot)) {
        throw new Problem(409, '任务文件已变化，请重新检查。');
    }

    const root = repository(state.directory, savedRoot);
    const current = head(root);

    if (current !== (state.commitId || state.gitBase)) {
        throw new Problem(409, 'Git HEAD 已变化。');
    }

    const paths = changedPaths(state);
    checkPaths(root, paths);

    if (state.commitId) {
        if (git(root, ['rev-list', '--parents', '-1', current]).trim() !== current + ' ' + state.gitBase) {
            throw new Problem(409, '提交与任务基线不符。');
        }

        const changed = git(root, ['diff', '--no-renames', '--name-only', '-z', state.gitBase, current, '--']);

        if (!samePaths(changed, paths)) {
            throw new Problem(409, '提交包含任务以外的改动或缺少任务文件。');
        }
    } else if (git(root, ['diff', '--cached', '--name-only', '--no-renames', '--', ...paths]) !== '') {
        throw new Problem(409, '任务文件已有暂存改动。');
    }

    return root;
}

function samePaths(changed: string, paths: string[]): boolean {

    return changed.split('\0').slice(0, -1).sort().join('\0') === paths.slice().sort().join('\0');
}

export function previewDiff(state: Execution, savedRoot: string): string {

    const root = checkedRoot(state, savedRoot);
    const paths = changedPaths(state);
    const options = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--stat', '--patch'];
    const parts = [git(root, ['diff', ...options, state.gitBase!, '--', ...paths])];

    if (!state.commitId) {
        const files = git(root, ['ls-files', '--others', '-z', '--', ...paths]);

        for (const file of files.split('\0').slice(0, -1)) {
            if (!paths.includes(file)) {
                throw new Problem(409, '新文件路径不一致。');
            }

            parts.push(git(root, ['diff', '--no-index', ...options, '--', '/dev/null', file], '', true));
        }
    }

    return parts.join('\n');
}

export function commitChanges(state: Execution, savedRoot: string, message: string): string {

    if (state.commitId) {
        throw new Problem(409, '本次任务已有提交。');
    }

    if (typeof message !== 'string') {
        throw new Problem(400, '请输入提交说明。');
    }

    if (    !message.trim()
        ||  message.length > 2000
        ||  message.includes('\0')) {
        throw new Problem(400, '提交说明须为 1 至 2000 个有效字符。');
    }

    const root = checkedRoot(state, savedRoot);
    const paths = changedPaths(state);
    const index = join(root, '.git', 'index');
    const lock = index + '.lock';
    let bLocked = false;

    try {
        // Keep the user's index intact even when adding a new file or committing fails.
        copyFileSync(index, lock, constants.COPYFILE_EXCL);
        bLocked = true;
        git(root, ['add', '-A', '--', ...paths], lock);
        const changed = git(root, ['diff', '--cached', '--no-renames', '--name-only', '-z', '--', ...paths], lock);

        if (!samePaths(changed, paths)) {
            throw new Problem(409, '任务文件未全部产生 Git 差异。');
        }

        if (head(root) !== state.gitBase) {
            throw new Problem(409, 'Git HEAD 已变化。');
        }

        if (!matchesWrites(state, savedRoot)) {
            throw new Problem(409, '任务文件已变化。');
        }

        git(root, ['commit', '--only', '--no-gpg-sign', '-m', message.trim(), '--', ...paths], lock);
        renameSync(lock, index);
        bLocked = false;
    } finally {
        if (bLocked) {
            unlinkSync(lock);
        }
    }

    return head(root);
}

export function revertChanges(state: Execution, savedRoot: string): string {

    if (!state.commitId) {
        throw new Problem(409, '尚无可回滚的任务提交。');
    }

    const root = checkedRoot(state, savedRoot);

    if (git(root, ['status', '--porcelain', '-uall', '--ignore-submodules=none']) !== '') {
        throw new Problem(409, '回滚前请清理工作区和暂存区。');
    }

    git(root, ['revert', '--no-edit', '--no-gpg-sign', state.commitId]);

    return head(root);
}
