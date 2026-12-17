import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import type { Socket } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { HubFailure, Store } from '../../packages/database/store';
import type { WindowInfo } from '../../packages/protocol/bridge';
import { excludedFile } from '../../packages/protocol/bridge';
import { includesPath } from '../../packages/session-reader/paths';
import { object } from '../../packages/session-reader/record';

interface Connected {
  info: WindowInfo;

  socket: WebSocket;
}

interface Waiting {
  windowId: string;

  resolve: (data: unknown) => void;

  reject: (error: Error) => void;

  timer: NodeJS.Timeout;
}

const registration = z.strictObject({
  id: z.uuid(), label: z.string().trim().min(1).max(150),
  type: z.literal('window'), roots: z.array(z.string().min(1).max(2048)).max(100),
});
const selection = z.strictObject({
  file: z.string().min(1).max(4096), first: z.int().positive(), last: z.int().positive(),
  bDirty: z.boolean(), text: z.string().max(120000),
});
const action = z.strictObject({
  windowId: z.uuid(), action: z.enum(['selection', 'file', 'jump']),
  file: z.string().max(4096).default(''), line: z.int().positive().default(1),
});

function contained(roots: string[], file: string) {

  let bFound = false;

  for (const root of roots) {
    if (includesPath(root, file)) {
      bFound = true;
      break;
    }
  }

  return bFound;
}

export class WindowRegistry extends EventEmitter {
  private readonly store: Store;

  private readonly secret = randomBytes(32).toString('hex');

  private readonly path: string;

  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 800000 });

  private readonly clients = new Map<string, Connected>();

  private readonly pending = new Map<string, Waiting>();

  private readonly timer: NodeJS.Timeout;

  public constructor(store: Store, directory: string) {

    super();
    this.store = store;
    this.path = join(directory, 'bridge.json');
    this.timer = setInterval(this.expire.bind(this), 6000).unref();
  }

  public announce(port: number) {

    const temporary = this.path + '.' + randomUUID();
    writeFileSync(temporary, JSON.stringify({ port, key: this.secret, bOpenWindow: true }), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.path);
  }

  public upgrade(request: IncomingMessage, socket: Socket, head: Buffer) {

    const values = (request.headers['sec-websocket-protocol'] ?? '').split(/,\s*/);
    const token = Buffer.from(values[1] ?? '');
    let bAllowed = false;

    if (request.headers.origin === 'vscode://codex-hub') {
      if (values[0] === 'codex-bridge') {
        if (token.length === this.secret.length) {
          bAllowed = timingSafeEqual(Buffer.from(this.secret), token);
        }
      }
    }

    if (bAllowed) {
      this.sockets.handleUpgrade(request, socket, head, this.connect.bind(this));
    } else {
      socket.destroy();
    }
  }

  public list() {

    const windows = [];

    for (const value of this.clients.values()) {
      windows.push(value.info);
    }

    return { windows };
  }

  public ask(raw: unknown) {

    const input = action.parse(raw);
    const client = this.clients.get(input.windowId);

    if (!client) {
      throw new HubFailure('目标窗口已离线');
    }

    if (input.action === 'jump') {
      if (!contained(client.info.roots, input.file)) {
        throw new HubFailure('目标路径不在所选窗口内');
      }

      if (excludedFile(input.file)) {
        throw new HubFailure('已排除敏感路径');
      }
    }

    const key = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const timer = setTimeout(this.timeout.bind(this), 8000, key);
    this.pending.set(key, { windowId: input.windowId, resolve, reject, timer });
    client.socket.send(JSON.stringify({ key, ...input }));
    return promise;
  }

  public close() {

    clearInterval(this.timer);

    for (const socket of this.sockets.clients) {
      socket.terminate();
    }

    this.sockets.close();

    try {
      const { key } = JSON.parse(readFileSync(this.path, 'utf8'));

      if (key === this.secret) {
        unlinkSync(this.path);
      }
    } catch {
      /* 其他本机服务可能已接管注册文件。 */
    }
  }

  private connect(socket: WebSocket) {

    socket.once('error', this.remove.bind(this, socket));
    socket.once('close', this.remove.bind(this, socket));
    socket.on('message', this.onMessage.bind(this, socket));
  }

  private onMessage(socket: WebSocket, data: Buffer) {

    try {
      const message = object(JSON.parse(data.toString()));

      if (message.type === 'window') {
        this.register(socket, registration.parse(message));
      } else if (message.type === 'open') {
        const current = this.clients.get(z.uuid().parse(message.id));

        if (current) {
          if (current.socket === socket) {
            this.emit('open', socket);
          }
        }
      } else if (message.type === 'reply') {
        this.reply(socket, message);
      }
    } catch {
      socket.close(1008);
    }
  }

  private register(socket: WebSocket, input: z.infer<typeof registration>) {

    const { id, label, roots } = input;
    const previous = this.clients.get(id);

    let bChanged = true;

    if (previous) {
      if (previous.socket !== socket) {
        socket.close(1008);
        bChanged = false;
      } else {
        previous.info.seen = Date.now();

        if (previous.info.label === label) {
          bChanged = JSON.stringify(previous.info.roots) !== JSON.stringify(roots);
        }
      }
    }

    if (bChanged) {
      this.clients.set(id, { info: { id, label, roots, seen: Date.now() }, socket });

      if (roots.length) {
        const hash = createHash('sha256').update(JSON.stringify(roots)).digest('hex').slice(0, 6);
        const name = 'VS Code · ' + label.slice(0, 72) + ' · ' + hash;
        this.store.transaction(this.store.assignRoots.bind(this.store, 'workspace', name, roots));
      }

      this.emit('change');
    }
  }

  private reply(socket: WebSocket, message: Record<string, unknown>) {

    const key = String(message.key);
    const item = this.pending.get(key);

    if (item) {
      const client = this.clients.get(item.windowId);

      if (client) {
        if (client.socket === socket) {
          this.resolveReply(key, item, client, message);
        }
      }
    }
  }

  private resolveReply(key: string, item: Waiting, client: Connected, message: Record<string, unknown>) {

    clearTimeout(item.timer);
    this.pending.delete(key);
    const row = object(message.result);

    if (message.error) {
      item.reject(new HubFailure('无法读取目标，请确认已打开普通文件并选择有效内容。'));
    } else if (row.file) {
      const selected = selection.safeParse(row);

      if (!selected.success) {
        item.reject(new HubFailure('引用格式无效'));
      } else if (!contained(client.info.roots, selected.data.file)) {
        item.reject(new HubFailure('所选文件位于工作区外'));
      } else if (excludedFile(selected.data.file)) {
        item.reject(new HubFailure('已排除敏感路径'));
      } else {
        item.resolve(selected.data);
      }
    } else {
      item.resolve({ opened: true });
    }
  }

  private timeout(key: string) {

    const request = this.pending.get(key);

    if (request) {
      clearTimeout(request.timer);
      this.pending.delete(key);
      request.reject(new HubFailure('VS Code 窗口未响应，请重新选择'));
    }
  }

  private remove(socket: WebSocket) {

    for (const [id, client] of this.clients) {
      if (client.socket === socket) {
        this.clients.delete(id);

        for (const [key, request] of this.pending) {
          if (request.windowId === id) {
            this.timeout(key);
          }
        }

        this.emit('change');
      }
    }
  }

  private expire() {

    for (const client of this.clients.values()) {
      if (Date.now() - client.info.seen > 20000) {
        client.socket.terminate();
      }
    }
  }
}
