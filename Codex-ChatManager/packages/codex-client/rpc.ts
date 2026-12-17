import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { createInterface } from 'node:readline';

export type JsonMap = Record<string, unknown>;

interface Pending {
  resolve: (data: JsonMap) => void;

  reject: (problem: Error) => void;

  timer: NodeJS.Timeout;
}

export class RpcFailure extends Error {
  public constructor(code: unknown) {

    super('App Server 请求失败 (' + String(code) + ')');
  }
}

export class CodexRpc extends EventEmitter {
  private readonly process: ChildProcessWithoutNullStreams;

  private readonly waiting = new Map<number, Pending>();

  private nextId = 1;

  private bClosed = false;

  public constructor(binary: string, home: string, cwd: string, extra: string[] = []) {

    super();

    this.process = spawn(binary, ['app-server', '--stdio', ...extra], {
      cwd,
      env: { ...process.env, CODEX_HOME: home },
      windowsHide: true,
      stdio: 'pipe',
    });
    this.process.on('error', this.disconnected.bind(this));
    this.process.on('exit', this.disconnected.bind(this));
    this.process.stdin.on('error', this.disconnected.bind(this));
    this.process.stderr.resume();
    createInterface({ input: this.process.stdout, crlfDelay: Infinity }).on('line', this.onLine.bind(this));
  }

  public async initialize(client = 'codex_hub') {

    const info = await this.request('initialize', {
      clientInfo: { name: client, title: 'Codex Hub', version: '0.3.0' },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: 'initialized', params: {} });
    return info;
  }

  public request(method: string, params: JsonMap, timeout = 15000) {

    const id = this.nextId;
    this.nextId += 1;
    const { promise, resolve, reject } = Promise.withResolvers<JsonMap>();

    if (this.bClosed) {
      reject(new Error('App Server 已断开'));
    } else {
      const timer = setTimeout(this.expire.bind(this), timeout, id, method);
      this.waiting.set(id, { resolve, reject, timer });
      this.write({ id, method, params });
    }

    return promise;
  }

  public answer(id: unknown, result: JsonMap) {

    this.write({ id, result });
  }

  public refuse(id: unknown) {

    this.write({ id, error: { code: -32601, message: 'Unsupported request' } });
  }

  public async close() {

    if (this.bClosed) {
      return;
    }

    const timer = setTimeout(this.terminate.bind(this), 1500);
    this.process.stdin.end();

    try {
      await once(this.process, 'exit');
    } finally {
      clearTimeout(timer);
    }
  }

  private terminate() {

    this.process.kill();
  }

  private onLine(line: string) {

    try {
      const message: JsonMap = JSON.parse(line);
      this.receive(message);
    } catch {
      this.emit('protocol-error');
    }
  }

  private receive(message: JsonMap) {

    if (typeof message.method === 'string') {
      this.emit('message', message);
    } else {
      const id = Number(message.id);
      const callback = this.waiting.get(id);

      if (callback) {
        clearTimeout(callback.timer);
        this.waiting.delete(id);

        if (message.error) {
          const problem = message.error as JsonMap;
          callback.reject(new RpcFailure(problem.code));
        } else {
          callback.resolve(message.result as JsonMap);
        }
      }
    }
  }

  private expire(id: number, method: string) {

    const pending = this.waiting.get(id);

    if (pending) {
      this.waiting.delete(id);
      pending.reject(new Error(`App Server 超时 · ${method}`));
    }
  }

  private disconnected() {

    if (this.bClosed) {
      return;
    }

    this.bClosed = true;

    for (const item of this.waiting.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('App Server 连接关闭'));
    }

    this.waiting.clear();
    this.emit('disconnected');
  }

  private write(data: JsonMap) {

    this.process.stdin.write(JSON.stringify(data) + '\n');
  }
}
