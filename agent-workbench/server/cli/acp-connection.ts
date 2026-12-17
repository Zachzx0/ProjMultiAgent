import type { CliProcess } from './managed.js';
import { setTimeout as delay } from 'node:timers/promises';
import { spawnCli, terminateCliTree } from './process.js';

type Payload = Record<string, unknown>;

interface PendingRequest {
    id: number;

    outcome: PromiseWithResolvers<Payload>;

    onUpdate?: (params: Payload) => void;
}

// 只有工作台定义的固定诊断可以显示给用户，解析器异常、原始行和第三方错误均不外传。
export class AcpProtocolError extends Error {
    public constructor(reason: string) {

        super('CLI ACP ' + reason);
    }
}

function readObject(value: unknown): Payload {

    if (    typeof value !== 'object'
        ||  value === null
        ||  Array.isArray(value)) {
        throw new AcpProtocolError('消息类型无效');
    }

    return value as Payload;
}

function parseMessage(line: string): Payload {

    let value: unknown;

    try {
        value = JSON.parse(line);
    } catch {
        throw new AcpProtocolError('输出行不是有效的 JSON');
    }

    return readObject(value);
}

export class AcpConnection {
    private readonly started = performance.now();

    private readonly child: CliProcess;

    private readonly closed = Promise.withResolvers<void>();

    private readonly decoder = new TextDecoder('utf-8', { fatal: true });

    private treeStopped = Promise.resolve();

    private bClosing = false;

    private startupMs = 0;

    private sequence = 0;

    private pending?: PendingRequest;

    private bytes = 0;

    private fragment = '';

    public constructor(executable: string, args: string[], cwd: string) {

        this.child = spawnCli(executable, args, cwd);
        this.child.once('spawn', this.recordSpawn.bind(this));
        this.child.once('exit', this.stop.bind(this, 'CLI ACP 进程已退出', false));
        this.child.once('close', this.finish.bind(this));
        this.child.on('error', this.stop.bind(this, 'CLI ACP 进程启动或运行失败', false));
        this.child.stdout.on('data', this.receive.bind(this));
        this.child.stdout.once('end', this.stop.bind(this, 'CLI ACP 输出意外结束'));

        for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) {
            stream.on('error', this.stop.bind(this, 'CLI ACP 通信失败', false));
        }

        this.child.stderr.resume();
    }

    public get bClosed(): boolean {

        return this.bClosing;
    }

    public get spawnMs(): number {

        return this.startupMs;
    }

    public async request(
        method: string, params: Payload, signal: AbortSignal, onUpdate?: (params: Payload) => void
    ): Promise<Payload> {

        if (this.bClosing) {
            throw new Error('CLI ACP 连接已关闭');
        }

        if (this.pending) {
            throw new Error('CLI ACP 上一个请求尚未完成');
        }

        if (signal.aborted) {
            this.stop('CLI 已取消');
            throw new Error('CLI 已取消');
        }

        this.sequence += 1;
        this.bytes = 0;
        const id = this.sequence;
        const outcome = Promise.withResolvers<Payload>();
        this.pending = { id, outcome, onUpdate };
        const cancel = this.cancel.bind(this, method, params.sessionId);
        signal.addEventListener('abort', cancel, { once: true });

        let result: Payload;

        try {
            this.send({ id, method, params });
            result = await outcome.promise;
        } finally {
            signal.removeEventListener('abort', cancel);
        }

        return result;
    }

    public async [Symbol.asyncDispose](): Promise<void> {

        if (!this.bClosing) {
            if (!this.pending) {
                // 正常结束时先用标准输入结束信号关闭服务，避免每次都运行系统终止命令。
                this.child.stdin.end();
                const timer = setTimeout(this.stop.bind(this, 'CLI ACP 连接已关闭'), 500);

                try {
                    await this.closed.promise;
                } finally {
                    clearTimeout(timer);
                }
            }
        }

        this.stop('CLI ACP 连接已关闭');
        await this.treeStopped;
        await this.closed.promise;
    }

    private recordSpawn(): void {

        this.startupMs = Math.round(performance.now() - this.started);
    }

    private finish(): void {

        this.stop('CLI ACP 进程已退出');
        this.closed.resolve();
    }

    private send(message: Payload): void {

        try {
            this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
        } catch {
            this.stop('CLI ACP 无法发送请求');
        }
    }

    private receive(chunk: Buffer): void {

        this.bytes += chunk.length;

        if (this.bytes > 32 * 1024 * 1024) {
            this.stop('CLI ACP 输出超出大小限制');
        }

        if (!this.bClosing) {
            try {
                const lines = this.decode(chunk).split('\n');
                lines[0] = this.fragment + lines[0];
                this.fragment = lines.pop() ?? '';

                for (const line of lines) {
                    if (this.bClosing) {
                        break;
                    }

                    if (line.trim()) {
                        this.dispatch(parseMessage(line));
                    }
                }
            } catch (error) {
                const message = error instanceof AcpProtocolError ? error.message : 'CLI ACP 会话更新处理失败';
                this.stop(message);
            }
        }
    }

    private decode(chunk: Buffer): string {

        let text: string;

        try {
            text = this.decoder.decode(chunk, { stream: true });
        } catch {
            throw new AcpProtocolError('输出不是有效的 UTF-8');
        }

        return text;
    }

    private dispatch(message: Payload): void {

        const { jsonrpc, id, method, params, result, error } = message;

        if (jsonrpc !== '2.0') {
            throw new AcpProtocolError('版本错误');
        }

        const request = this.pending;

        if (method !== undefined) {
            if (typeof method !== 'string') {
                throw new AcpProtocolError('方法无效');
            }

            if (    result !== undefined
                ||  error !== undefined) {
                throw new AcpProtocolError('消息冲突');
            }

            if (id !== undefined) {
                this.denyRequest(method, id);
            } else if (method === 'session/update') {
                const update = readObject(params);

                if (request) {
                    if (request.onUpdate) {
                        request.onUpdate(update);
                    }
                } else {
                    const { sessionUpdate } = readObject(update.update);
                    const guarded = ['current_mode_update', 'config_option_update', 'tool_call', 'tool_call_update'];

                    if (guarded.includes(String(sessionUpdate))) {
                        this.stop('CLI ACP 空闲期间会话设置或工具状态已改变');
                    }
                }
            }
        } else if (!request) {
            this.stop('CLI ACP 收到意外回复');
        } else if (id !== request.id) {
            this.stop('CLI ACP 回复编号不匹配');
        } else if (error !== undefined) {
            this.stop('CLI ACP 请求失败');
        } else {
            request.outcome.resolve(readObject(result));
            this.pending = undefined;
        }
    }

    private denyRequest(method: string, id: unknown): void {

        if (    typeof id !== 'string'
            &&  !Number.isSafeInteger(id)) {
            throw new AcpProtocolError('请求编号无效');
        }

        if (method === 'session/request_permission') {
            this.send({ id, result: { outcome: { outcome: 'cancelled' } } });
        } else {
            this.send({ id, error: { code: -32601, message: 'Method not found' } });
        }
    }

    private cancel(method: string, sessionId: unknown): void {

        if (method === 'session/prompt') {
            this.send({ method: 'session/cancel', params: { sessionId } });
        }

        this.stop('CLI 已取消', method === 'session/prompt');
    }

    private stop(message: string, bFlushCancel = false): void {

        if (this.bClosing) {
            return;
        }

        this.bClosing = true;
        this.treeStopped = this.terminate(bFlushCancel);

        if (this.pending) {
            this.pending.outcome.reject(new Error(message));
            this.pending = undefined;
        }
    }

    private async terminate(bFlushCancel: boolean): Promise<void> {

        if (bFlushCancel) {
            // 给取消通知留出短暂传输时间，不能无限等待对端读取。
            await delay(100);
        }

        await terminateCliTree(this.child);
        this.child.stdin.destroy();
        this.child.stdout.destroy();
        this.child.stderr.destroy();
    }
}
