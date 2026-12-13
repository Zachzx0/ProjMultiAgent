import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { executablePath, isLocalPath } from './config.js';
import { failureMessage } from './decode.js';

interface Command {
    file: string;

    args: string[];

    env: NodeJS.ProcessEnv;
}

const maxBytes = 4 * 1024 * 1024;

function npmCommand(path: string, source: string, args: string[]): Command {

    const match = /"%(?:dp0%|~dp0)[\\/]?(node_modules[\\/][\w@./\\-]+)"\s+%\*/i.exec(source);

    if (!match) {
        throw new Error();
    }

    const parts = match[1].split(/[\\/]/);

    if (parts.includes('..')) {
        throw new Error();
    }

    const script = resolve(dirname(path), ...parts);

    if (!['', '.js', '.cjs', '.mjs'].includes(extname(script))) {
        throw new Error();
    }
    if (!statSync(script).isFile()) {
        throw new Error();
    }

    return { file: process.execPath, args: [script, ...args], env: process.env };
}

function harnessCommand(source: string, args: string[]): Command {

    const root = /^set "DSH_ROOT=([^"\r\n]+)"\r?$/im.exec(source);

    if (!root) {
        throw new Error();
    }
    if (!isLocalPath(root[1])) {
        throw new Error();
    }

    const script = join(root[1], 'apps', 'cli', 'src', 'bin.ts');
    const loader = join(root[1], 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs');
    const tsconfig = join(root[1], 'tsconfig.json');
    const url = pathToFileURL(loader).href;
    const lines = source.split(/\r?\n/);

    for (const line of [
        'set "DSH_BIN=%DSH_ROOT%\\apps\\cli\\src\\bin.ts"',
        'set "TSX_LOADER=' + url + '"',
        'set "TSX_TSCONFIG_PATH=%DSH_ROOT%\\tsconfig.json"',
        'node --import "%TSX_LOADER%" "%DSH_BIN%" %*'
    ]) {
        if (!lines.includes(line)) {
            throw new Error();
        }
    }

    for (const file of [script, loader, tsconfig]) {
        if (!statSync(file).isFile()) {
            throw new Error();
        }
    }

    const env = { ...process.env, TSX_TSCONFIG_PATH: tsconfig };

    return { file: process.execPath, args: ['--import', url, script, ...args], env };
}

function resolveCommand(path: string, args: string[]): Command {

    let command: Command;

    try {
        const file = executablePath(path);

        if (extname(file).toLowerCase() === '.cmd') {
            if (statSync(file).size > 65536) {
                throw new Error();
            }

            // Extract only known entry points. Never execute the batch source.
            const source = readFileSync(file, 'utf8');

            if (basename(file).toLowerCase() === 'dsh.cmd') {
                command = harnessCommand(source, args);
            } else {
                command = npmCommand(file, source, args);
            }
        } else {
            command = { file, args, env: process.env };
        }
    } catch {
        throw new Error('CLI 路径不可用，需要本地 .exe 或标准 npm .cmd');
    }

    return command;
}

class Execution {
    private readonly outcome = Promise.withResolvers<string>();

    private readonly stdout: Buffer[] = [];

    private readonly stderr: Buffer[] = [];

    private readonly cancel = this.stop.bind(this, 'CLI 已取消');

    private readonly timer: NodeJS.Timeout;

    private bytes = 0;

    private bStopping = false;

    private treeStopped = Promise.resolve();

    private failure = '';

    public constructor(
        private readonly child: ChildProcessWithoutNullStreams,
        private readonly signal: AbortSignal,
        private readonly bProbe: boolean,
        timeout: number
    ) {

        this.timer = setTimeout(this.stop.bind(this, 'CLI 运行超时'), timeout);
        signal.addEventListener('abort', this.cancel, { once: true });

        child.once('error', this.launchFailed.bind(this));
        child.once('close', this.closed.bind(this));
        child.stdout.on('data', this.collect.bind(this, this.stdout));
        child.stderr.on('data', this.collect.bind(this, this.stderr));
        child.stdin.on('error', this.inputFailed.bind(this));
    }

    public run(input: string): Promise<string> {

        this.child.stdin.end(input, 'utf8');

        return this.outcome.promise;
    }

    private inputFailed(): void {

        if (!this.bStopping) {
            this.failure = 'CLI 未能接收输入';
        }
    }

    private launchFailed(): void {

        if (!this.bStopping) {
            this.failure = 'CLI 启动失败，请检查路径和执行权限';
        }
    }

    private collect(destination: Buffer[], chunk: Buffer): void {

        this.bytes += chunk.length;

        if (this.bytes > maxBytes) {
            this.stop('CLI 输出超出大小限制');
        } else {
            destination.push(chunk);
        }
    }

    private stop(message: string): void {

        if (this.bStopping) {
            return;
        }

        this.bStopping = true;
        this.failure = message;

        const pid = this.child.pid;

        if (this.child.exitCode === null) {
            if (pid !== undefined) {
                this.terminateTree(pid);
            }
        }

        this.child.stdin.destroy();
        this.child.stdout.destroy();
        this.child.stderr.destroy();
    }

    private terminateTree(pid: number): void {

        try {
            if (process.platform === 'win32') {
                const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
                const killer = spawn(taskkill, ['/T', '/F', '/PID', String(pid)], {
                    windowsHide: true, shell: false, stdio: 'ignore', timeout: 3000
                });

                const stopped = Promise.withResolvers<void>();
                this.treeStopped = stopped.promise;
                killer.once('error', this.killParent.bind(this));
                killer.once('close', this.killParent.bind(this));
                killer.once('close', stopped.resolve.bind(null, undefined));
            } else {
                process.kill(-pid, 'SIGKILL');
            }
        } catch {
            this.killParent();
        }
    }

    private killParent(): void {

        if (this.child.exitCode === null) {
            this.child.kill('SIGKILL');
        }
    }

    private async closed(code: unknown): Promise<void> {

        clearTimeout(this.timer);
        this.signal.removeEventListener('abort', this.cancel);

        const output = Buffer.concat(this.stdout).toString('utf8');
        const diagnostics = Buffer.concat(this.stderr).toString('utf8');

        if (this.bStopping) {
            await this.treeStopped;
            this.outcome.reject(new Error(this.failure));
        } else if (typeof code !== 'number') {
            this.outcome.reject(new Error(this.failure || 'CLI 意外中断'));
        } else if (code !== 0) {
            const fallback = 'CLI 执行失败（退出码 ' + code + '）';
            this.outcome.reject(new Error(failureMessage(diagnostics + '\n' + output, fallback)));
        } else if (this.failure) {
            this.outcome.reject(new Error(this.failure));
        } else if (this.bProbe) {
            this.outcome.resolve(output || diagnostics);
        } else {
            this.outcome.resolve(output);
        }
    }
}

export async function execute(
    executable: string, args: string[], cwd: string, input: string, signal: AbortSignal, timeout: number, bProbe = false
): Promise<string> {

    if (signal.aborted) {
        throw new Error('CLI 已取消');
    }

    const command = resolveCommand(executable, args);
    let child: ChildProcessWithoutNullStreams;

    try {
        child = spawn(command.file, command.args, {
            cwd, env: command.env, windowsHide: true, shell: false, detached: process.platform !== 'win32'
        });
    } catch {
        throw new Error('CLI 启动失败，请检查路径和参数');
    }

    const execution = new Execution(child, signal, bProbe, timeout);

    return execution.run(input);
}
