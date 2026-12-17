import { createHash, type Hash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ProjectCommand } from '../../shared/project.js';
import { Problem } from '../problem.js';
import { projectDirectory } from '../project.js';

interface Plan {
    file: string;

    args: string[];

    cwd: string;

    digest: string;

    bVerbatim: boolean;
}

const batch = /\.(bat|cmd)$/i;
const npm = /^npm(?:\.cmd)?$/i;
const powerShell = /^(?:powershell|pwsh)(?:\.exe)?$/i;
const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

function validatePath(path: string): void {

    if (/^(?:[\\/]{2}|[a-z]:(?![\\/]))|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(path)) {
        throw new Problem(400, '程序和脚本仅支持本机路径，不能包含上级目录。');
    }

    if (/[:*?"<>|\x00-\x1f]/.test(path.replace(/^[a-z]:[\\/]/i, ''))) {
        throw new Problem(400, '程序或脚本路径无效。');
    }

    if (process.platform === 'win32') {
        if (/^[\\/]/.test(path)) {
            throw new Problem(400, '绝对路径必须包含盘符。');
        }
    }
}

function quoteBatch(value: string): string {

    if (/["&|<>%!^()\x00-\x1f]/.test(value)) {
        throw new Problem(400, '批处理路径或参数含不支持的特殊字符。');
    }

    return '"' + value + '"';
}

function scriptArgument(file: string, args: string[]): string {

    const name = basename(file);
    let entry = '';

    if (powerShell.test(name)) {
        let index = 0;

        while (/^-(?:NoLogo|NoProfile|NonInteractive)$/i.test(args[index])) {
            index++;
        }

        if (!/^-File$/i.test(args[index])) {
            throw new Problem(400, 'PowerShell 仅支持 -File 指定 .ps1 脚本。');
        }

        if (!/\.ps1$/i.test(args[index + 1])) {
            throw new Problem(400, 'PowerShell 仅支持 -File 指定 .ps1 脚本。');
        }

        entry = args[index + 1];
    } else if (/^(?:node|python[\d.]*|py|ruby|perl)(?:\.exe)?$/i.test(name)) {
        for (const value of args) {
            if (/^(?:-c|-e|-p|--eval|--print)(?:=|$)/i.test(value)) {
                throw new Problem(400, '请指定脚本文件，不能执行内联代码。');
            }

            if (!value.startsWith('-')) {
                entry = value;
                break;
            }
        }
    }

    if (entry) {
        validatePath(entry);
    }

    return entry;
}

export function validateProgram(command: ProjectCommand): void {

    const { file, args, cwd } = command;
    validatePath(file);
    validatePath(cwd);

    if (isAbsolute(cwd)) {
        throw new Problem(400, '工作目录应相对于项目根目录。');
    }

    if (/^(?:cmd|command|bash|sh|zsh|dash|fish|wsl)(?:\.exe|\.com)?$/i.test(basename(file))) {
        throw new Problem(400, '请直接指定程序或脚本，不能使用命令解释器。');
    }

    if (    batch.test(file)
        &&  !npm.test(file)) {
        quoteBatch(file);
        args.forEach(quoteBatch);
    }

    scriptArgument(file, args);
}

function inside(root: string, file: string): boolean {

    const path = relative(root, file);

    return     path !== '..'
           &&  !path.startsWith('..' + sep)
           &&  !isAbsolute(path);
}

function fromPath(name: string, root: string): string {

    const extensions = [''];

    if (process.platform === 'win32') {
        if (!extname(name)) {
            extensions.splice(0, 1, '.exe', '.cmd', '.bat');
        }
    }

    let result = '';

    for (const directory of (process.env.PATH ?? '').split(delimiter)) {
        if (!isAbsolute(directory)) {
            continue;
        }

        if (/^[\\/]{2}/.test(directory)) {
            continue;
        }

        for (const suffix of extensions) {
            const file = join(directory, name + suffix);
            const stat = statSync(file, { throwIfNoEntry: false });

            if (    stat
                &&  stat.isFile()) {
                const target = realpathSync.native(file);

                if (!inside(root, target)) {
                    result = target;
                    break;
                }
            }
        }

        if (result) {
            break;
        }
    }

    if (!result) {
        throw new Problem(400, 'PATH 中找不到 ' + name + '，项目内程序请使用 ./ 开头的路径。');
    }

    return result;
}

export function projectNode(root: string): string {

    let file: string;

    if (process.versions.electron) {
        file = fromPath('node', root);
    } else {
        // Windows 版本管理器可能通过目录联接启动当前 Node。校验和执行都使用真实程序路径。
        file = realpathSync.native(process.execPath);

        if (inside(root, file)) {
            throw new Problem(400, 'Node 运行程序不能从待检查项目中隐式选择。');
        }
    }

    return file;
}

function isRuntimeEntry(program: string): boolean {

    let bEntry = false;

    if (!process.versions.electron) {
        bEntry = program === process.execPath;
    } else if (process.platform === 'win32') {
        const directory = process.env.NVM_SYMLINK ?? '';

        if (isAbsolute(directory)) {
            bEntry = relative(join(directory, 'node.exe'), program) === '';
        }
    }

    return bEntry;
}

function resolveProgram(file: string, root: string, cwd: string): string {

    let program: string;

    if (/^node(?:\.exe)?$/i.test(file)) {
        program = projectNode(root);
    } else if (/[\\/]/.test(file)) {
        program = resolve(cwd, file);

        // 只解析宿主已经选中的程序，保留用户指定的其他路径和项目内脚本的链接检查。
        if (!inside(root, program)) {
            if (isRuntimeEntry(program)) {
                const target = projectNode(root);

                if (target === realpathSync.native(program)) {
                    program = target;
                }
            }
        }
    } else {
        program = fromPath(file, root);
    }

    return program;
}

function fileDigest(file: string, savedRoot: string): Buffer {

    projectDirectory(dirname(file), savedRoot);

    if (!lstatSync(file).isFile()) {
        throw new Problem(400, '项目程序、脚本和清单必须是普通文件。');
    }

    const bytes = Buffer.allocUnsafe(128 * 1024);
    const content = createHash('sha256');
    const fd = openSync(file, 'r');

    try {
        let size = readSync(fd, bytes);

        while (size > 0) {
            content.update(bytes.subarray(0, size));
            size = readSync(fd, bytes);
        }
    } finally {
        closeSync(fd);
    }

    return content.digest();
}

function hashFile(hash: Hash, file: string, savedRoot: string, digests: Map<string, Buffer>): void {

    let digest = digests.get(file);

    if (!digest) {
        digest = fileDigest(file, savedRoot);
        digests.set(file, digest);
    }

    hash.update(JSON.stringify(file)).update(digest);
}

function npmScript(root: string): string {

    const bin = dirname(projectNode(root));
    let script = join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js');

    if (process.platform !== 'win32') {
        script = realpathSync.native(fromPath('npm', root));
    }

    return script;
}

export function prepareCommand(
    command: ProjectCommand, root: string, savedRoot: string, digests = new Map<string, Buffer>()
): Plan {

    const cwd = projectDirectory(resolve(root, command.cwd), savedRoot);
    const hash = createHash('sha256').update(JSON.stringify(cwd));
    const plan = { cwd, file: command.file, args: command.args, bVerbatim: false, digest: '' };

    try {
        if (npm.test(command.file)) {
            const script = npmScript(root);
            hashFile(hash, join(cwd, 'package.json'), savedRoot, digests);
            hashFile(hash, script, savedRoot, digests);
            plan.file = projectNode(root);
            plan.args = [script, '--prefix', cwd, '--workspaces=false', ...command.args];
        } else {
            plan.file = resolveProgram(command.file, root, cwd);
            validateProgram({ ...command, file: plan.file });
            const entry = scriptArgument(plan.file, command.args);

            if (entry) {
                hashFile(hash, resolve(cwd, entry), savedRoot, digests);
            }

            if (batch.test(plan.file)) {
                hashFile(hash, plan.file, savedRoot, digests);
                const line = [plan.file, ...command.args].map(quoteBatch).join(' ');
                plan.file = join(system, 'cmd.exe');
                plan.args = ['/d', '/v:off', '/s', '/c', '"' + line + '"'];
                plan.bVerbatim = true;
            } else if (/\.ps1$/i.test(plan.file)) {
                hashFile(hash, plan.file, savedRoot, digests);
                plan.args = ['-NoProfile', '-NonInteractive', '-File', plan.file, ...command.args];
                plan.file = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
            }
        }

        hashFile(hash, plan.file, savedRoot, digests);
        plan.digest = hash.digest('hex');
    } catch (error) {
        if (error instanceof Problem) {
            throw error;
        }

        throw new Problem(400, '无法读取步骤程序、入口脚本或 package.json，请检查路径和权限。');
    }

    return plan;
}
