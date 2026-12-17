import { spawn, ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { lstatSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { executablePath, isLocalPath } from './config.js';
import { failureMessage } from './decode.js';
import { desktopHarnessCommand, desktopLauncher, forwardedLauncher, readLauncher } from './desktop-launchers.js';
import { ManagedProcess, processes, type CliProcess } from './managed.js';
import { projectNode } from './project-command.js';
import type { CallMeter } from './metrics.js';

interface Command {
    file: string;

    args: string[];

    env: NodeJS.ProcessEnv;

    bVerbatim?: boolean;
}

const maxBytes = 4 * 1024 * 1024;

function timeLabel(ms: number): string {

    let label = ms + ' 毫秒';

    if (ms >= 60000) {
        const minutes = Math.floor(ms / 60000);
        const seconds = Math.floor(ms % 60000 / 1000);
        label = minutes + ' 分钟';

        if (seconds) {
            label += ' ' + seconds + ' 秒';
        }
    }

    return label;
}

export type OutputSink = (chunk: Buffer, bDiagnostic: boolean) => void;

export function hasActivity(chunk: Buffer, bDiagnostic: boolean): boolean {

    let bActive = false;

    if (!bDiagnostic) {
        bActive = /\S/.test(chunk.toString('utf8'));
    }

    return bActive;
}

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

interface ResolvedCommand extends Command {
    entry: string;
}

function resolveCommand(path: string, args: string[]): ResolvedCommand {

    let command: Command;
    let entry: string;
    let source = '';

    try {
        entry = executablePath(path);

        if (extname(entry).toLowerCase() === '.cmd') {
            source = readLauncher(entry);
            const target = forwardedLauncher(entry, source);

            if (target !== entry) {
                entry = target;

                if (extname(entry).toLowerCase() === '.cmd') {
                    source = readLauncher(entry);
                }
            }
        }

        // 只提取已知入口，绝不交给命令解释器执行。
        if (extname(entry).toLowerCase() === '.exe') {
            command = { file: entry, args, env: process.env };
        } else if (entry.toLowerCase() === desktopLauncher('dsh').toLowerCase()) {
            command = desktopHarnessCommand(entry, source, args);
        } else if (basename(entry).toLowerCase() === 'dsh.cmd') {
            command = harnessCommand(source, args);
        } else {
            command = npmCommand(entry, source, args);
        }
    } catch (error) {
        if (error instanceof Error) {
            if (error.message.startsWith('CLI 路径不可用')) {
                throw error;
            }

            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                throw new Error('CLI 路径不可用，找不到启动文件或其依赖，请核对安装目录');
            }
        }

        throw new Error('CLI 路径不可用，无法识别启动脚本，请选择本机 .exe、标准 npm 或受支持的桌面版入口');
    }

    return { ...command, entry };
}

export function discoverableEntry(path: string): string {

    let entry = '';

    try {
        entry = resolveCommand(path, []).entry;
    } catch {
        // 单个失效的包装脚本不应挡住后续目录中的可用入口。
    }

    return entry;
}

export function isNpmCodex(path: string): boolean {

    let bMatched = false;

    if (basename(path).toLowerCase() === 'codex.cmd') {
        try {
            const command = resolveCommand(path, []);
            const script = join(dirname(path), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');

            if (command.file === process.execPath) {
                bMatched = command.args[0].toLowerCase() === script.toLowerCase();
            }
        } catch {
            // 损坏的包装脚本不能抢占仍可用的桌面版。
        }
    }

    return bMatched;
}

function launchMessage(error: unknown, cwd: string): string {

    let message = 'CLI 启动失败，请检查路径和参数';
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : '';

    try {
        if (!statSync(cwd).isDirectory()) {
            message = 'CLI 工作目录无效，请重新选择项目目录';
        } else if (code === 'ENOENT' || code === 'ENOTDIR') {
            message = 'CLI 可执行文件未找到，请检查安装位置并更新 CLI 路径';
        } else if (code === 'EACCES' || code === 'EPERM') {
            message = 'CLI 启动被拒绝，请检查程序执行权限和工作目录访问权限';
        }
    } catch {
        message = 'CLI 工作目录不存在或无法访问，请检查项目路径和访问权限';
    }

    return message;
}

interface ProcessOutput {
    output: string;

    diagnostics: string;
}

function killParent(child: ChildProcessWithoutNullStreams): void {

    if (child.exitCode === null) {
        if (child.signalCode === null) {
            child.kill('SIGKILL');
        }
    }
}

export async function terminateCliTree(child: CliProcess): Promise<void> {

    if (child instanceof ManagedProcess) {
        await child.stop();
    } else if (child instanceof ChildProcess) {
        await terminateLocalTree(child as ChildProcessWithoutNullStreams);
    }
}

async function terminateLocalTree(child: ChildProcessWithoutNullStreams): Promise<void> {

    const pid = child.pid;

    if (child.exitCode === null && child.signalCode === null) {
        if (pid !== undefined) {
            try {
                if (process.platform === 'win32') {
                    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
                    // 多个任务同时中断时，Windows 枚举进程树可能超过 3 秒。过早终止 taskkill 会遗留子进程。
                    const killer = spawn(taskkill, ['/T', '/F', '/PID', String(pid)], {
                        windowsHide: true, shell: false, stdio: 'ignore', timeout: 15000
                    });

                    const stopped = Promise.withResolvers<void>();
                    killer.once('error', killParent.bind(null, child));
                    killer.once('close', killParent.bind(null, child));
                    killer.once('close', stopped.resolve.bind(null, undefined));
                    await stopped.promise;
                } else {
                    process.kill(-pid, 'SIGKILL');
                }
            } catch {
                killParent(child);
            }
        }
    }
}

class Execution {
    private readonly outcome = Promise.withResolvers<ProcessOutput>();

    private readonly stdout: Buffer[] = [];

    private readonly stderr: Buffer[] = [];

    private readonly cancel = this.stop.bind(this, 'CLI 已取消');

    private readonly timer?: NodeJS.Timeout;

    private idleTimer?: NodeJS.Timeout;

    private readonly started = performance.now();

    private lastActivity = this.started;

    private bytes = 0;

    private bStopping = false;

    private treeStopped = Promise.resolve();

    private failure = '';

    private launchFailure = '';

    public constructor(
        private readonly child: CliProcess,
        cwd: string,
        private readonly signal: AbortSignal,
        timeout: number,
        private readonly output?: OutputSink,
        private readonly limit = maxBytes,
        idleMs = 0,
        private readonly onActivity?: () => void,
        private readonly meter?: CallMeter
    ) {

        if (timeout > 0) {
            this.timer = setTimeout(this.timedOut.bind(this, '总时限', timeout), timeout);
        }

        if (idleMs > 0 && idleMs < timeout) {
            this.idleTimer = setTimeout(this.timedOut.bind(this, '空闲时限', idleMs), idleMs);
        }

        signal.addEventListener('abort', this.cancel, { once: true });

        if (meter) {
            child.once('spawn', meter.spawned.bind(meter));
        }

        // DSH 分别通知主命令退出和整个作业回收。后者有自己的时限，完成前仍须响应取消。
        if (child instanceof ManagedProcess) {
            child.once('exit', this.clearRunTimers.bind(this));
        }

        child.once('error', this.launchFailed.bind(this, cwd));
        child.once('close', this.closed.bind(this));
        child.stdout.on('data', this.collect.bind(this, this.stdout));
        child.stderr.on('data', this.collect.bind(this, this.stderr));
        child.stdin.on('error', this.inputFailed.bind(this));
    }

    public run(input: string): Promise<ProcessOutput> {

        this.child.stdin.end(input, 'utf8');

        return this.outcome.promise;
    }

    private inputFailed(): void {

        if (!this.bStopping) {
            this.failure = 'CLI 未能接收输入';
        }
    }

    private launchFailed(cwd: string, error: Error): void {

        if (!this.bStopping) {
            this.launchFailure = launchMessage(error, cwd);
        }
    }

    private collect(destination: Buffer[], chunk: Buffer): void {

        this.bytes += chunk.length;

        if (this.bytes > this.limit) {
            this.stop('CLI 输出超出大小限制');
        } else {
            destination.push(chunk);
            const bDiagnostic = destination === this.stderr;

            if (this.meter) {
                if (!bDiagnostic) {
                    this.meter.stdout(chunk);
                }
            }

            if (hasActivity(chunk, bDiagnostic)) {
                this.lastActivity = performance.now();

                if (this.idleTimer) {
                    this.idleTimer.refresh();
                }

                if (this.onActivity) {
                    this.onActivity();
                }
            }

            if (this.output) {
                this.output(chunk, bDiagnostic);
            }
        }
    }

    private timedOut(reason: string, limitMs: number): void {

        const now = performance.now();
        const elapsed = Math.round(now - this.started);
        const idle = Math.round(now - this.lastActivity);

        this.stop(`CLI 运行超时（${reason} ${timeLabel(limitMs)}，已运行 ${timeLabel(elapsed)}，连续无有效标准输出 ${timeLabel(idle)}）`);
    }

    private stop(message: string): void {

        if (this.bStopping) {
            return;
        }

        this.bStopping = true;
        this.failure = message;

        this.treeStopped = terminateCliTree(this.child);

        this.child.stdin.destroy();
        this.child.stdout.destroy();
        this.child.stderr.destroy();
    }

    private clearRunTimers(): void {

        clearTimeout(this.timer);
        clearTimeout(this.idleTimer);
        delete this.idleTimer;
    }

    private async closed(code: unknown): Promise<void> {

        if (this.meter) {
            this.meter.closed();
        }

        this.clearRunTimers();
        this.signal.removeEventListener('abort', this.cancel);

        const output = Buffer.concat(this.stdout).toString('utf8');
        const diagnostics = Buffer.concat(this.stderr).toString('utf8');

        if (this.bStopping) {
            await this.treeStopped;
        }

        let stopError = '';

        if (this.child instanceof ManagedProcess) {
            stopError = this.child.stopError;
        }

        if (stopError) {
            this.outcome.reject(new Error(stopError));
        } else if (this.bStopping) {
            this.outcome.reject(new Error(this.failure));
        } else if (this.launchFailure) {
            this.outcome.reject(new Error(this.launchFailure));
        } else if (typeof code !== 'number') {
            this.outcome.reject(new Error(this.failure || 'CLI 意外中断'));
        } else if (code !== 0) {
            const fallback = 'CLI 执行失败（退出码 ' + code + '）';
            this.outcome.reject(new Error(failureMessage(diagnostics + '\n' + output, fallback)));
        } else if (this.failure) {
            this.outcome.reject(new Error(this.failure));
        } else {
            this.outcome.resolve({ output, diagnostics });
        }
    }
}

function environmentKey(key: string): string {

    let name = key;

    if (process.platform === 'win32') {
        name = key.toUpperCase();
    }

    return name;
}

function managedEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {

    // 只传显式改动，让宿主保留凭据过滤。项目检查的白名单之外用 undefined 删除继承项。
    const overrides: NodeJS.ProcessEnv = {};
    const retained = new Set(Object.keys(env).map(environmentKey));

    for (const key of Object.keys(process.env)) {
        if (!retained.has(environmentKey(key))) {
            overrides[key] = undefined;
        }
    }

    for (const [key, value] of Object.entries(env)) {
        if (value !== process.env[key]) {
            overrides[key] = value;
        }
    }

    return overrides;
}

function spawnCommand(command: Command, cwd: string): CliProcess {

    let child: CliProcess;
    const service = processes.getStore();
    const env = { ...command.env };

    if (process.versions.electron) {
        if (command.file === process.execPath) {
            env.ELECTRON_RUN_AS_NODE = '1';
        }
    }

    try {
        let provider;

        if (service) {
            if (service.spawn) {
                if (!command.bVerbatim) {
                    provider = { spawn: service.spawn.bind(service) };
                }
            }
        }

        if (provider) {
            child = new ManagedProcess(provider, [command.file, ...command.args], cwd, managedEnvironment(env));
        } else {
            child = spawn(command.file, command.args, {
                cwd, env, windowsHide: true, shell: false, detached: process.platform !== 'win32',
                windowsVerbatimArguments: command.bVerbatim ?? false
            });
        }
    } catch (error) {
        throw new Error(launchMessage(error, cwd));
    }

    return child;
}

export function spawnCli(executable: string, args: string[], cwd: string): CliProcess {

    return spawnCommand(resolveCommand(executable, args), cwd);
}

async function launch(
    command: Command, cwd: string, input: string, signal: AbortSignal, timeout: number,
    output?: OutputSink, limit = maxBytes, idleMs = 0, onActivity?: () => void, meter?: CallMeter
): Promise<ProcessOutput> {

    if (signal.aborted) {
        throw new Error('CLI 已取消');
    }

    if (meter) {
        meter.start();
    }

    const child = spawnCommand(command, cwd);
    const execution = new Execution(child, cwd, signal, timeout, output, limit, idleMs, onActivity, meter);

    return execution.run(input);
}

export async function executeCaptured(
    executable: string, args: string[], cwd: string, input: string, signal: AbortSignal, timeout: number,
    output?: OutputSink, idleMs = 0, onActivity?: () => void, meter?: CallMeter
): Promise<ProcessOutput> {

    if (signal.aborted) {
        throw new Error('CLI 已取消');
    }

    const command = resolveCommand(executable, args);
    const limit = output ? 32 * 1024 * 1024 : maxBytes;

    return launch(command, cwd, input, signal, timeout, output, limit, idleMs, onActivity, meter);
}

export async function execute(
    executable: string, args: string[], cwd: string, input: string, signal: AbortSignal, timeout: number,
    bProbe = false, output?: OutputSink, idleMs = 0, onActivity?: () => void
): Promise<string> {

    const result = await executeCaptured(executable, args, cwd, input, signal, timeout, output, idleMs, onActivity);
    const probeText = result.output || result.diagnostics;

    return bProbe ? probeText : result.output;
}

export async function runProjectScript(
    stage: string, cwd: string, signal: AbortSignal, output: OutputSink
): Promise<void> {

    if (!['build', 'test'].includes(stage)) {
        throw new Error('CLI 项目检查步骤无效');
    }

    // 显式限定项目根目录，防止 npm 在缺少 package.json 时改用上级项目。
    const manifest = lstatSync(join(cwd, 'package.json'), { throwIfNoEntry: false });

    if (manifest === undefined) {
        throw new Error('CLI 所选项目根目录缺少 package.json');
    }

    if (!manifest.isFile()) {
        throw new Error('CLI 项目 package.json 必须是普通文件');
    }

    const node = projectNode(cwd);
    const npm = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const args = [npm, '--prefix', cwd, '--workspaces=false'];

    if (stage === 'build') {
        args.push('run', 'build');
    } else {
        args.push('test');
    }

    await launchProject(node, args, cwd, signal, output, 600000, false);
}

export async function launchProject(
    file: string, args: string[], cwd: string, signal: AbortSignal, output: OutputSink,
    timeout: number, bVerbatim: boolean
): Promise<void> {

    const env: NodeJS.ProcessEnv = { CI: 'true', NO_COLOR: '1', npm_config_update_notifier: 'false' };

    for (const key of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'HOME', 'USERPROFILE', 'TEMP', 'TMP',
        'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'LANG']) {
        env[key] = process.env[key];
    }

    const command = { file, args, env, bVerbatim };

    await launch(command, cwd, '', signal, timeout, output, 16 * 1024 * 1024);
}
