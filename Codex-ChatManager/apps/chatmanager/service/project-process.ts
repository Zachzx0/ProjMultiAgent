import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { overlaps, pathKey } from './files';

export interface Launch {
  binary: string;

  args: string[];

  cwd: string;

  env: NodeJS.ProcessEnv;

  timeout: number;

  maxBytes: number;

  bKeepTail?: boolean;
}

export interface Output {
  code: number;

  out: string;

  error: string;
}

// 只从系统配置的绝对路径查找程序，禁止工作区中的同名可执行文件遮蔽工具。
export function program(root: string, name: string) {

  const filename = process.platform === 'win32' ? name + '.exe' : name;
  let found = '';

  for (const part of (process.env.PATH ?? '').split(delimiter)) {
    const folder = part.replace(/^"|"$/gu, '');

    if (!isAbsolute(folder)) {
      continue;
    }

    const path = join(folder, filename);

    if (existsSync(path)) {
      const real = realpathSync.native(path);

      if (!overlaps(pathKey(root), pathKey(real))) {
        found = real;
        break;
      }
    }
  }

  if (!found) {
    throw new Error('未找到本机 ' + name + '，请检查工具安装和 PATH。');
  }

  return found;
}

export function localEnvironment() {

  const env: NodeJS.ProcessEnv = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(?:GIT_|CHATMANAGER_|CODEX_|VSCODE_|ELECTRON_|NODE_OPTIONS$|INIT_CWD$|PWD$|.*(?:TOKEN|API_KEY|SECRET|PASSWORD)$)/iu.test(key)) {
      env[key] = value;
    }
  }

  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'never';
  env.GIT_PAGER = 'cat';
  return env;
}

export function redact(value: string) {

  return value.replace(/\x1b\[[0-9;]*[a-z]/giu, '')
    .replace(/(https?:\/\/)[^\s/]*@/giu, '$1***@')
    .replace(/((?:token|password|secret|api[_-]?key)\s*[:=]\s*)[^\s&]+/giu, '$1***')
    .replace(/(authorization:\s*(?:basic|bearer)\s+)\S+/giu, '$1***');
}

function terminate(child: ChildProcess) {

  const pid = child.pid;

  if (pid) {
    if (process.platform === 'win32') {
      const binary = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
      const killer = spawn(binary, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', child.kill.bind(child, 'SIGKILL'));
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  }
}

class CommandOutput {
  private readonly limit: number;

  private readonly bTail: boolean;

  private readonly child: ChildProcess;

  private readonly result = Promise.withResolvers<Output>();

  private out = Buffer.alloc(0);

  private error = Buffer.alloc(0);

  private reason = '';

  private bStopRequested = false;

  public constructor(spec: Launch) {

    this.limit = spec.maxBytes;
    this.bTail = Boolean(spec.bKeepTail);
    const child = spawn(spec.binary, spec.args, {
      cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    child.stdout.on('data', this.collect.bind(this, false));
    child.stderr.on('data', this.collect.bind(this, true));
    child.once('error', this.failed.bind(this));
    child.once('close', this.finished.bind(this));
  }

  public async wait(signal: AbortSignal, timeout: number) {

    const cancel = this.stop.bind(this, '操作已中断，请核对工程或 Git 状态。');
    const timer = setTimeout(this.stop.bind(this, '操作超时，已请求终止，请核对结果。'), timeout);
    signal.addEventListener('abort', cancel, { once: true });
    let output: Output;

    try {
      output = await this.result.promise;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }

    return output;
  }

  private collect(bError: boolean, chunk: Buffer) {

    const before = bError ? this.error : this.out;
    let buffer = Buffer.concat([before, chunk]);

    if (buffer.length > this.limit) {
      if (!this.bTail) {
        this.stop('结果过大，请限制到更小的子目录或指定文件。');
      }

      buffer = buffer.subarray(buffer.length - this.limit);
    }

    if (bError) {
      this.error = buffer;
    } else {
      this.out = buffer;
    }
  }

  private stop(reason: string) {

    if (this.bStopRequested) {
      return;
    }

    terminate(this.child);
    this.reason = reason;
    this.bStopRequested = true;
  }

  private failed(error: Error) {

    this.result.reject(new Error('无法启动本机工具。' + redact(error.message)));
  }

  private finished(code: number) {

    if (this.reason) {
      this.result.reject(new Error(this.reason));
    } else {
      this.result.resolve({ code: code ?? -1, out: this.out.toString(), error: this.error.toString() });
    }
  }
}

export async function runLocal(spec: Launch, signal: AbortSignal) {

  signal.throwIfAborted();
  const child = new CommandOutput(spec);
  return child.wait(signal, spec.timeout);
}
