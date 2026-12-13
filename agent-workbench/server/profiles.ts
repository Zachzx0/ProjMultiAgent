import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { ProfileInfo, ProjectCommand, ProjectProfile } from '../shared/project.js';
import { launchProject, type OutputSink } from './cli/process.js';
import { prepareCommand, validateProgram } from './cli/project-command.js';
import { Problem } from './problem.js';
import { projectDirectory } from './project.js';

function record(value: unknown): Record<string, unknown> {

    if (    typeof value !== 'object'
        ||  value === null) {
        throw new Problem(400, '项目配置和步骤必须是对象。');
    }

    if (Array.isArray(value)) {
        throw new Problem(400, '项目配置和步骤不能是数组。');
    }

    return value as Record<string, unknown>;
}

function field(value: unknown, max: number, bArgument = false): string {

    if (typeof value !== 'string') {
        throw new Problem(400, '项目名称、程序、参数和目录必须是文本。');
    }

    if (value.length > max) {
        throw new Problem(400, '项目配置字段过长。');
    }

    if (/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value)) {
        throw new Problem(400, '项目配置含无效字符。');
    }

    const result = bArgument ? value : value.trim();

    if (!bArgument) {
        if (!result) {
            throw new Problem(400, '请填写项目配置名称、程序和工作目录。');
        }
    }

    return result;
}

function parseCommand(value: unknown): ProjectCommand {

    const row = record(value);
    const file = field(row.file, 2048);
    const cwd = row.cwd === undefined ? '.' : field(row.cwd, 2048);
    const minutes = row.minutes;

    if (    typeof minutes !== 'number'
        ||  !Number.isInteger(minutes)
        ||  minutes < 1
        ||  minutes > 1440) {
        throw new Problem(400, '步骤时限必须是 1 至 1440 分钟的整数。');
    }

    if (!Array.isArray(row.args)) {
        throw new Problem(400, '步骤参数必须是数组。');
    }

    if (row.args.length > 128) {
        throw new Problem(400, '每个步骤最多 128 个参数。');
    }

    const args: string[] = [];

    for (const item of row.args) {
        args.push(field(item, 4096, true));
    }

    if (args.join(' ').length > 24000) {
        throw new Problem(400, '步骤参数总长度过长。');
    }

    const command = { file, args, cwd, minutes };
    validateProgram(command);

    return command;
}

export function parseProfile(input: unknown): ProjectProfile {

    const row = record(input);
    const profile: ProjectProfile = { name: field(row.name, 120) };

    if (row.build !== undefined) {
        profile.build = parseCommand(row.build);
    }

    if (row.test !== undefined) {
        profile.test = parseCommand(row.test);
    }

    if (    !profile.build
        &&  !profile.test) {
        throw new Problem(400, '请至少配置一个构建或测试步骤。');
    }

    return profile;
}

function detectPreset(root: string): string {

    const names = readdirSync(root);
    let preset = 'custom';

    if (    names.includes('ProjectSettings')
        &&  names.includes('Assets')) {
        preset = 'unity';
    } else if (    names.some(isUnreal)
               ||  names.includes('Engine')) {
        preset = 'unreal';
    } else if (names.includes('package.json')) {
        preset = 'npm';
    } else if (names.includes('CMakeLists.txt')) {
        preset = 'cmake';
    } else if (names.some(isDotNet)) {
        preset = 'dotnet';
    }

    return preset;
}

function isUnreal(name: string): boolean {

    return /\.uproject$/i.test(name);
}

function isDotNet(name: string): boolean {

    return /\.(slnx?|csproj|fsproj|vbproj)$/i.test(name);
}

export function profileDigest(directory: string, savedRoot: string, profile: ProjectProfile): string {

    const root = projectDirectory(directory, savedRoot);
    const parsed = parseProfile(profile);
    const hash = createHash('sha256').update(JSON.stringify(parsed));
    // 同一次快照内共用程序只读一次。下次确认或启动重新读取文件。
    const digests = new Map<string, Buffer>();

    for (const command of [parsed.build, parsed.test]) {
        if (command) {
            hash.update(prepareCommand(command, root, savedRoot, digests).digest);
        }
    }

    return hash.digest('hex');
}

export async function runProfileCommand(
    command: ProjectCommand, directory: string, savedRoot: string, signal: AbortSignal, output: OutputSink
): Promise<void> {

    const root = projectDirectory(directory, savedRoot);
    const plan = prepareCommand(parseCommand(command), root, savedRoot);

    await launchProject(plan.file, plan.args, plan.cwd, signal, output, command.minutes * 60000, plan.bVerbatim);
}

function profilePath(root: string, savedRoot: string, bCreate: boolean): string {

    if (!isAbsolute(savedRoot)) {
        throw new Problem(500, 'Saved 目录必须使用绝对路径。');
    }

    const core = join(savedRoot, 'Core');

    for (const directory of [resolve(savedRoot), core]) {
        if (bCreate) {
            mkdirSync(directory, { recursive: true });
        }

        const info = lstatSync(directory, { throwIfNoEntry: false });

        if (info) {
            if (!info.isDirectory()) {
                throw new Problem(500, '工作台存储目录不能是链接或文件。');
            }
        }
    }

    const key = process.platform === 'win32' ? root.toUpperCase() : root;
    const id = createHash('sha256').update(key).digest('hex');

    return join(core, 'project-' + id + '.json');
}

export function readProfile(directory: string, savedRoot: string): ProfileInfo {

    const root = projectDirectory(directory, savedRoot);
    const file = profilePath(root, savedRoot, false);
    const info: ProfileInfo = { revision: '', bChanged: false, preset: detectPreset(root) };

    try {
        const stat = lstatSync(file, { throwIfNoEntry: false });

        if (stat) {
            if (!stat.isFile()) {
                throw new Error();
            }

            if (stat.nlink !== 1) {
                throw new Error();
            }

            if (stat.size > 256 * 1024) {
                throw new Error();
            }

            const source = readFileSync(file, 'utf8');
            const row = record(JSON.parse(source));

            info.profile = parseProfile(row.profile);
            info.revision = createHash('sha256').update(source).digest('hex');

            try {
                info.bChanged = profileDigest(root, savedRoot, info.profile) !== row.digest;
            } catch {
                info.bChanged = true;
            }
        }
    } catch {
        throw new Problem(500, '无法读取项目配置，请检查 Saved/Core 下的项目配置文件。');
    }

    return info;
}

export function saveProfile(
    directory: string, savedRoot: string, input: unknown, expectedRevision: string
): ProfileInfo {

    const root = projectDirectory(directory, savedRoot);
    const profile = parseProfile(input);
    const current = readProfile(root, savedRoot);

    if (expectedRevision !== current.revision) {
        throw new Problem(409, '项目配置已更新，请重新加载后再保存。');
    }

    const digest = profileDigest(root, savedRoot, profile);
    const nonce = randomUUID();
    const source = JSON.stringify({ nonce, profile, digest });
    const file = profilePath(root, savedRoot, true);
    const temp = file + '.' + nonce + '.tmp';

    try {
        writeFileSync(temp, source, { flag: 'wx', mode: 0o600, flush: true });

        try {
            renameSync(temp, file);
        } finally {
            rmSync(temp, { force: true });
        }
    } catch {
        throw new Problem(500, '项目配置保存失败，请检查 Saved/Core 访问权限。');
    }

    const revision = createHash('sha256').update(source).digest('hex');

    return { profile, revision, bChanged: false, preset: current.preset };
}
