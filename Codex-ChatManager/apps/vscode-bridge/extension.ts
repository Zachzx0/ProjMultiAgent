import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  commands, env, extensions, window, workspace, Selection as EditorSelection, Uri, type ExtensionContext, type TextEditor,
} from 'vscode';
import WebSocket from 'ws';
import { dataRoot } from '../../packages/protocol/location';
import { excludedFile, type Selection } from '../../packages/protocol/bridge';
import { includesPath } from '../../packages/session-reader/paths';

interface Command {
  action: string;

  key: string;

  file: string;

  line: number;
}

function roots() {

  const paths: string[] = [];

  for (const folder of workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme === 'file') {
      paths.push(folder.uri.fsPath);
    }
  }

  return paths;
}

function requireFile(path: string) {

  let bMatch = false;

  if (!isAbsolute(path)) {
    throw new Error('路径必须为绝对路径');
  }

  if (/^(?:\\\\|\/\/)/.test(path)) {
    throw new Error('不允许网络路径');
  }

  if (excludedFile(path)) {
    throw new Error('已排除敏感路径');
  }

  for (const root of roots()) {
    if (includesPath(root, path)) {
      const resolved = realpathSync(path);

      if (excludedFile(resolved)) {
        throw new Error('已排除敏感路径');
      }

      if (includesPath(realpathSync(root), resolved)) {
        bMatch = true;
        break;
      }
    }
  }

  if (!bMatch) {
    throw new Error('当前文件不在工作区内');
  }
}

function snapshot(editor: TextEditor, bSelection: boolean): Selection {

  const { document, selection } = editor;

  if (document.uri.scheme !== 'file') {
    throw new Error('请选择工作区中的本地文件');
  }

  const file = document.uri.fsPath;
  requireFile(file);

  if (bSelection) {
    if (selection.isEmpty) {
      throw new Error('请在目标窗口中选择文本');
    }
  }

  const text = bSelection ? document.getText(selection) : document.getText();

  if (text.length > 120000) {
    throw new Error('内容过长，请缩小选区');
  }

  const first = bSelection ? selection.start.line + 1 : 1;
  const last = first + text.split('\n').length - (text.endsWith('\n') ? 2 : 1);
  return { file, first, last: Math.max(first, last), bDirty: document.isDirty, text };
}

async function navigate(file: string, line: number) {

  requireFile(file);
  const doc = await workspace.openTextDocument(Uri.file(file));
  const where = doc.lineAt(Math.min(doc.lineCount - 1, Math.max(0, line - 1))).range;
  await window.showTextDocument(doc, { selection: new EditorSelection(where.start, where.end) });
}

function launchEnvironment() {

  const variables = { ...process.env };
  const extension = extensions.getExtension('openai.chatgpt');

  if (!variables.HUB_CODEX_BIN) {
    if (extension) {
      if (process.platform === 'win32') {
        const cpu = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
        const executable = join(extension.extensionPath, 'bin', 'windows-' + cpu, 'codex.exe');

        if (existsSync(executable)) {
          variables.HUB_CODEX_BIN = executable;
        }
      }
    }
  }

  return variables;
}

async function startHub() {

  const directory = join(__dirname, 'runtime');
  const script = join(directory, 'server.cjs');
  const node = process.platform === 'win32' ? 'node.exe' : 'node';
  const child = spawn(node, [script, '--web', '--open', '--exit-when-idle'], {
    cwd: directory, detached: true, windowsHide: true, stdio: 'ignore', env: launchEnvironment(),
  });
  await once(child, 'spawn');
  child.unref();
}

class Bridge {
  private readonly id = randomUUID();

  private readonly timer: NodeJS.Timeout;

  private socket?: WebSocket;

  private bConnected = false;

  private bConnecting = false;

  private bCanOpen = false;

  private bLaunching = false;

  public constructor() {

    this.timer = setInterval(this.check.bind(this), 5000);
    this.check();
  }

  public dispose() {

    clearInterval(this.timer);

    if (this.socket) {
      this.socket.close();
    }
  }

  public async openHub() {

    if (!workspace.isTrusted) {
      void window.showErrorMessage('请在受信任的本地 VS Code 工作区打开 Codex Hub。');
    } else if (env.remoteName) {
      void window.showErrorMessage('当前窗口是远程工作区，请从本地 VS Code 窗口打开 Codex Hub。');
    } else if (this.bConnected && this.bCanOpen) {
      this.send({ type: 'open', id: this.id });
    } else if (!this.bLaunching) {
      this.bLaunching = true;

      try {
        await startHub();
        void window.showInformationMessage('正在打开 Codex Hub 独立窗口。');
      } catch {
        void window.showErrorMessage('启动 Codex Hub 失败，请确认 Node.js 24.15 或更新的 24.x 版本可用。');
      } finally {
        this.bLaunching = false;
      }
    }
  }

  public status() {

    const label = this.bConnected ? '已连接' : '未连接，请先启动 Codex Hub 本机服务';
    void window.showInformationMessage('Codex Hub · ' + label + ' · ' + this.id.slice(0, 8));
  }

  public register() {

    if (this.bConnected) {
      const label = workspace.name ?? '未命名工作区';
      this.send({ type: 'window', id: this.id, label, roots: roots() });
    }
  }

  private check() {

    if (workspace.isTrusted) {
      if (this.bConnected) {
        this.register();
      } else if (!this.bConnecting) {
        this.tryConnect();
      }
    }
  }

  private tryConnect() {

    try {
      const text = readFileSync(join(dataRoot(), 'bridge.json'), 'utf8');
      const { port, key, bOpenWindow } = JSON.parse(text);
      this.bCanOpen = bOpenWindow === true;

      if (Number.isInteger(port)) {
        if (/^[0-9a-f]{64}$/.test(key)) {
          this.connect(port, key);
        }
      }
    } catch {
      this.bConnecting = false;
    }
  }

  private connect(port: number, key: string) {

    this.bConnecting = true;
    const client = new WebSocket('ws://127.0.0.1:' + port + '/bridge', ['codex-bridge', key], {
      origin: 'vscode://codex-hub', handshakeTimeout: 3500, maxPayload: 16384,
    });
    this.socket = client;
    client.once('open', this.open.bind(this));
    client.once('error', this.disconnect.bind(this));
    client.once('close', this.disconnect.bind(this));
    client.on('message', this.message.bind(this, client));
  }

  private open() {

    this.bConnected = true;
    this.bConnecting = false;
    this.register();
  }

  private disconnect() {

    this.bConnecting = false;
    this.bConnected = false;
  }

  private async message(client: WebSocket, buffer: Buffer) {

    let key = '';

    try {
      if (client !== this.socket) {
        throw new Error('连接已过期');
      }

      if (!workspace.isTrusted) {
        throw new Error('工作区未受信任');
      }

      const command: Command = JSON.parse(buffer.toString());
      key = command.key;

      if (command.action === 'openFailed') {
        void window.showErrorMessage('无法打开 Codex Hub 独立窗口，请检查本机浏览器。');
      } else if (command.action === 'jump') {
        await navigate(command.file, command.line);
        this.send({ type: 'reply', key, result: {} });
      } else if (command.action === 'selection' || command.action === 'file') {
        const editor = window.activeTextEditor;

        if (!editor) {
          throw new Error('没有活动编辑器');
        }

        this.send({ type: 'reply', key, result: snapshot(editor, command.action === 'selection') });
      }
    } catch {
      this.send({ type: 'reply', key, error: '请确认窗口中已打开工作区内的普通文件，选区非空且不超过 12 万字。' });
    }
  }

  private send(data: object) {

    if (this.socket) {
      if (this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify(data));
      }
    }
  }
}

export function activate(context: ExtensionContext) {

  const bridge = new Bridge();
  context.subscriptions.push(bridge, commands.registerCommand('codexHubBridge.open', bridge.openHub.bind(bridge)),
    commands.registerCommand('codexHubBridge.status', bridge.status.bind(bridge)),
    workspace.onDidChangeWorkspaceFolders(bridge.register.bind(bridge)));
}
