import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { desktopBinary } from '../../../packages/chatmanager/desktop-binary';
import { object, string, type RecordData } from '../../../packages/session-reader/record';

interface Pending {
  method: string;

  resolve: (response: RecordData) => void;

  reject: (problem: Error) => void;

  timeout: NodeJS.Timeout;
}

function executable(tool: string) {

  const env = process.env;
  const candidates: string[] = [];

  if (tool === 'Codex') {
    if (env.CHATMANAGER_MODEL_CODEX) {
      candidates.push(env.CHATMANAGER_MODEL_CODEX);
    } else {
      const modules = join(env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai');
      candidates.push(join(modules, 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'));
      candidates.push(join(homedir(), '.local', 'bin', 'codex.exe'));
      candidates.push(desktopBinary());
    }
  } else if (env.CHATMANAGER_MODEL_AGY) {
    candidates.push(env.CHATMANAGER_MODEL_AGY);
  } else {
    candidates.push(join(homedir(), '.gemini', 'bin', 'agy.exe'));
  }

  let binary = '';

  for (const item of candidates) {
    if (isAbsolute(item)) {
      if (existsSync(item)) {
        binary = item;
        break;
      }
    }
  }

  if (!binary) {
    const variable = tool === 'Codex' ? 'CHATMANAGER_MODEL_CODEX' : 'CHATMANAGER_MODEL_AGY';
    throw new Error('未找到 ' + tool + ' 的本机程序。请检查安装位置，或用 ' + variable + ' 指定程序绝对路径。');
  }

  return binary;
}

function agentArgs() {

  const name = 'chatmanager-acp-v1';
  const directory = join(homedir(), '.gemini', name);
  const file = join(directory, 'settings.json');
  const deny = ['read_file(*)', 'write_file(*)', 'command(*)', 'unsandboxed(*)',
    'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'];
  const content = JSON.stringify({ permissions: { deny } });
  mkdirSync(directory, { recursive: true, mode: 0o700 });

  if (!existsSync(file)) {
    writeFileSync(file, content, { flag: 'wx', mode: 0o600 });
  }

  if (readFileSync(file, 'utf8') !== content) {
    throw new Error('Antigravity 专用限制已变化，请先核对 chatmanager-acp-v1 设置。');
  }

  return ['acp', '--app-data-dir', name, '--include-default-customizations=false', '--sandbox', '--disable-telemetry'];
}

function sandboxArgs() {

  return [
    'app-server', '--stdio', '-c', 'features.apps=false', '-c', 'features.shell_tool=false',
    '-c', 'features.multi_agent=false', '-c', 'features.memories=false', '-c', 'features.js_repl=false',
    '-c', 'web_search="disabled"',
  ];
}

function rpcError(method: string, error: RecordData) {

  const message = string(error.message);
  let reason = '工具拒绝了 ' + method + '（' + String(error.code) + '）。请检查工具版本、登录状态和模型。';

  if (/login|authenticat|sign in|unauthorized|credential/i.test(message)) {
    reason = '工具未登录或登录已失效，请在原工具中重新登录。';
  } else if (/quota|rate.limit|resource exhausted/i.test(message)) {
    reason = '工具额度不足或暂时限流，未自动重试。';
  }

  return new Error(reason);
}

// 每轮使用专属子进程、空工作目录和标准输入输出。工作区路径、数据库位置都不作为启动参数。
export class Transport extends EventEmitter {
  public readonly cwd: string;

  private readonly child: ChildProcessWithoutNullStreams;

  private readonly waiting = new Map<number, Pending>();

  private bClosed = false;

  private nextId = 1;

  public constructor(tool: string) {

    super();
    const binary = executable(tool);
    let args: string[];

    if (tool === 'Codex') {
      args = sandboxArgs();
    } else {
      args = agentArgs();
    }

    this.cwd = mkdtempSync(join(tmpdir(), 'chatmanager-turn-'));
    const env = { ...process.env };
    delete env.CHATMANAGER_HOME;
    delete env.CHATMANAGER_EXPORT_HOME;
    delete env.CODEX_THREAD_ID;
    delete env.INIT_CWD;
    delete env.PWD;

    if (env.CHATMANAGER_MODEL_HOME) {
      env.CODEX_HOME = env.CHATMANAGER_MODEL_HOME;
    }

    this.child = spawn(binary, args, { cwd: this.cwd, env, windowsHide: true, stdio: 'pipe' });
    this.child.on('error', this.close.bind(this));
    this.child.on('close', this.close.bind(this));
    this.child.stdin.on('error', this.close.bind(this));
    this.child.stdout.on('error', this.close.bind(this));
    this.child.stderr.resume();
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', this.receive.bind(this));
  }

  public request(method: string, params: RecordData, time = 30000) {

    const id = this.nextId;
    this.nextId += 1;
    const { promise, resolve, reject } = Promise.withResolvers<RecordData>();

    if (this.bClosed) {
      reject(new Error('工具已断开。'));
    } else {
      const timeout = setTimeout(this.expire.bind(this), time, id);
      this.waiting.set(id, { method, resolve, reject, timeout });
      this.write({ id, method, params });
    }

    return promise;
  }

  public write(message: RecordData) {

    if (!this.bClosed) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }
  }

  public close() {

    if (this.bClosed) {
      return;
    }

    this.child.stdin.end();

    if (this.child.exitCode === null) {
      this.child.kill();
    }

    for (const pending of this.waiting.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('工具连接中断，未重发请求。'));
    }

    this.waiting.clear();
    this.bClosed = true;
    this.emit('offline');

    try {
      rmdirSync(this.cwd);
    } catch {
      // 只删除本轮空目录。工具在退出前可能仍持有该目录。
    }
  }

  private receive(line: string) {

    try {
      const packet = object(JSON.parse(line));

      if (packet.method) {
        this.emit('event', packet);
      } else {
        this.complete(packet);
      }
    } catch {
      this.close();
    }
  }

  private complete(packet: RecordData) {

    const id = Number(packet.id);
    const pending = this.waiting.get(id);

    if (pending) {
      clearTimeout(pending.timeout);
      this.waiting.delete(id);

      if (packet.error) {
        pending.reject(rpcError(pending.method, object(packet.error)));
      } else {
        pending.resolve(object(packet.result));
      }
    }
  }

  private expire(id: number) {

    const pending = this.waiting.get(id);

    if (pending) {
      this.waiting.delete(id);
      pending.reject(new Error('工具响应超时 · ' + pending.method + '。未自动重发。'));
    }
  }
}
