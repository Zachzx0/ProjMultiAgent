import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';

interface Outcome {
    exitCode: unknown;
}

interface Handle {
    stdin: Writable;

    stdout: Readable;

    stderr: Readable;

    done: Promise<Outcome>;

    terminate(): void;

    waitForExit(signal: AbortSignal): Promise<boolean>;
}

export interface SubprocessService {
    spawn(spec: {
        argv: string[];
        cwd: string;
        env: NodeJS.ProcessEnv;
        graceMs: number;
        stdio: { stdin: string; stdout: string; stderr: string };
    }): Handle;
}

export const processes = new AsyncLocalStorage<Partial<SubprocessService>>();

export interface CliProcess {
    stdin: Writable;

    stdout: Readable;

    stderr: Readable;

    once: EventEmitter['once'];

    on: EventEmitter['on'];
}

// The DSH provider owns the process tree. Do not hand a synthetic PID to taskkill.
export class ManagedProcess extends EventEmitter implements CliProcess {
    public readonly stdin: Writable;

    public readonly stdout: Readable;

    public readonly stderr: Readable;

    private readonly handle: Handle;

    private bClosing = false;

    private readonly closed = Promise.withResolvers<void>();

    private exitCode: unknown = null;

    private terminationFailure = '';

    public constructor(service: SubprocessService, argv: string[], cwd: string, env: NodeJS.ProcessEnv) {

        super();
        this.handle = service.spawn({
            argv, cwd, env, graceMs: 2000, stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' }
        });

        this.stdin = this.handle.stdin;
        this.stdout = this.handle.stdout;
        this.stderr = this.handle.stderr;
        queueMicrotask(this.emit.bind(this, 'spawn'));
        void this.handle.done.then(this.done.bind(this), this.failed.bind(this));
    }

    public get stopError(): string {

        return this.terminationFailure;
    }

    public stop(): Promise<void> {

        if (this.bClosing) {
            return this.closed.promise;
        }

        this.bClosing = true;
        void this.closeRange();

        return this.closed.promise;
    }

    private async closeRange(): Promise<void> {

        // done 只代表主命令结束。即使正常退出，也要收回仍由宿主管理的辅助进程。
        try {
            this.handle.terminate();
            // 主命令已经返回时，繁忙的 Windows 宿主可能稍后才确认作业退出。主动取消仍按原时限处理。
            const waitMs = typeof this.exitCode === 'number' ? 15000 : 4000;
            const bExited = await this.handle.waitForExit(AbortSignal.timeout(waitMs));

            if (!bExited) {
                this.terminationFailure = 'CLI 等待宿主子进程退出超时，请检查是否仍有进程在运行。';
            }
        } catch {
            this.terminationFailure = 'CLI 宿主无法确认子进程已退出，请检查是否仍有进程在运行。';
        }

        // 宿主失去观察能力时 done 也可能一直不返回。让取消和关闭共用同一个完成通知。
        if (this.terminationFailure) {
            this.exitCode = null;
            console.warn(this.terminationFailure);
        }

        this.stdin.destroy();
        this.stdout.destroy();
        this.stderr.destroy();
        this.closed.resolve();
        this.emit('close', this.exitCode);
    }

    private done(outcome: Outcome): void {

        if (!this.bClosing) {
            this.exitCode = outcome.exitCode;
            this.emit('exit', outcome.exitCode);
            void this.stop();
        }
    }

    private failed(error: unknown): void {

        if (!this.bClosing) {
            this.emit('error', error);
            void this.stop();
        }
    }
}
