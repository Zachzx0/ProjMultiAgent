import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { Hub, failure } from './hub';
import { HubFailure } from '../../packages/database/store';
import { Execution } from './execution';
import { reveal } from './reveal';
import { WindowRegistry } from './bridge';
import { openWindow } from './window';

const envelope = z.strictObject({ name: z.string().min(1).max(72), args: z.record(z.string(), z.unknown()) });
const policy = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src data: blob:", "font-src data:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
];

async function parseBody(request: IncomingMessage) {

  const buffers: Buffer[] = [];
  let size = 0;

  for await (const buffer of request) {
    size += buffer.length;

    if (size > 12582912) {
      throw new HubFailure('单次请求不能超过 12 MB');
    }

    buffers.push(buffer);
  }

  return envelope.parse(JSON.parse(Buffer.concat(buffers).toString('utf8')));
}

function matchesSecret(secret: string, supplied = '') {

  const expected = Buffer.from(secret);
  const actual = Buffer.from(supplied);
  let bValid = false;

  if (expected.length === actual.length) {
    bValid = timingSafeEqual(expected, actual);
  }

  return bValid;
}

export class WebService {
  public readonly execution: Execution;

  private readonly hub: Hub;

  private readonly registry: WindowRegistry;

  private readonly token = randomBytes(32).toString('hex');

  private readonly server = createServer(this.handle.bind(this));

  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  private readonly html = readFileSync(join(__dirname, 'index.html'));

  private host = '';

  private revision = '';

  private timer?: NodeJS.Timeout;

  private bClosing = false;

  private lastUse = Date.now();

  private readonly bExitWhenIdle = process.argv.includes('--exit-when-idle');

  public constructor(hub: Hub) {

    this.hub = hub;
    this.registry = new WindowRegistry(hub.store, hub.options.directory);
    this.registry.on('change', this.broadcast.bind(this));
    this.registry.on('open', this.openFromEditor.bind(this));
    this.execution = new Execution(hub.store, hub.options);
    this.execution.on('change', this.broadcast.bind(this));
    this.execution.on('live', this.broadcastLive.bind(this));
    this.execution.on('finished', this.updateHistory.bind(this));
    this.server.on('upgrade', this.upgrade.bind(this));
    this.hub.on('change', this.broadcast.bind(this));
  }

  public async listen(port: number) {

    this.server.listen(port, '127.0.0.1');
    await once(this.server, 'listening');
    const address = this.server.address() as AddressInfo;
    this.host = '127.0.0.1:' + address.port;
    this.registry.announce(address.port);
    this.timer = setInterval(this.poll.bind(this), 1300);
    void this.hub.start();
    return this.address();
  }

  public async close() {

    if (this.bClosing) {
      return;
    }

    this.bClosing = true;
    clearInterval(this.timer);

    for (const socket of this.sockets.clients) {
      socket.terminate();
    }

    this.sockets.close();
    this.registry.close();
    this.server.close();
    this.server.closeAllConnections();
    await this.execution.close();
    await this.hub.close();
  }

  private address() {

    return 'http://' + this.host + '/#' + this.token;
  }

  private async openFromEditor(socket: WebSocket) {

    this.lastUse = Date.now();

    try {
      await openWindow(this.address());
    } catch {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ action: 'openFailed' }));
      }
    }
  }

  private closeIfIdle() {

    if (this.sockets.clients.size) {
      this.lastUse = Date.now();
    } else if (this.execution.hasActive()) {
      this.lastUse = Date.now();
    } else if (Date.now() - this.lastUse > 120000) {
      void this.close();
    }
  }

  private poll() {

    const db = this.hub.store;
    const data = db.get<{ data_version: number }>('PRAGMA data_version');
    const changes = db.get<{ count: number }>('SELECT total_changes() count');
    const version = [data.data_version, changes.count, this.hub.sync.bScanning].join('/');

    if (version !== this.revision) {
      this.revision = version;
      this.broadcast();
    }

    if (this.bExitWhenIdle) {
      this.closeIfIdle();
    }
  }

  private broadcast() {

    for (const socket of this.sockets.clients) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send('refresh');
      }
    }
  }

  private broadcastLive(id: string) {

    for (const socket of this.sockets.clients) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send('live/' + id);
      }
    }
  }

  private async updateHistory() {

    await this.hub.sync.rescan();
    this.broadcast();
  }

  private trusted(request: IncomingMessage) {

    let bAllowed = false;

    if (request.headers.host === this.host) {
      bAllowed = request.headers.origin === 'http://' + this.host;
    }

    return bAllowed;
  }

  private upgrade(request: IncomingMessage, socket: Socket, head: Buffer) {

    if (request.url === '/bridge') {
      if (request.headers.host === this.host) {
        this.registry.upgrade(request, socket, head);
      } else {
        socket.destroy();
      }
    } else {
      this.connectEvents(request, socket, head);
    }
  }

  private connectEvents(request: IncomingMessage, socket: Socket, head: Buffer) {

    const protocols = (request.headers['sec-websocket-protocol'] ?? '').split(/,\s*/);
    let bAllowed = false;

    if (this.trusted(request)) {
      if (request.url === '/events') {
        if (protocols[0] === 'codex-hub') {
          bAllowed = matchesSecret(this.token, protocols[1]);
        }
      }
    }

    if (bAllowed) {
      this.sockets.handleUpgrade(request, socket, head, this.connected.bind(this));
    } else {
      socket.destroy();
    }
  }

  private connected(socket: WebSocket) {

    socket.on('error', this.disconnect.bind(this, socket));
    socket.send('refresh');
  }

  private disconnect(socket: WebSocket) {

    socket.terminate();
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {

    const csp = [...policy, "connect-src 'self' ws://" + this.host];
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', csp.join('; '));
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (request.headers.host !== this.host) {
      response.writeHead(403).end();
    } else if (request.method === 'GET') {
      if (request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(this.html);
      } else {
        response.writeHead(404).end();
      }
    } else if (request.method !== 'POST') {
      response.writeHead(404).end();
    } else if (request.url !== '/api') {
      response.writeHead(404).end();
    } else if (!this.trusted(request)) {
      response.writeHead(403).end();
    } else if (!matchesSecret('Bearer ' + this.token, request.headers.authorization)) {
      response.writeHead(401).end();
    } else if (request.headers['content-type'] !== 'application/json') {
      response.writeHead(415).end();
    } else {
      await this.execute(request, response);
    }
  }

  private async execute(request: IncomingMessage, response: ServerResponse) {

    response.setHeader('Content-Type', 'application/json; charset=utf-8');

    try {
      const { name, args } = await parseBody(request);
      const result = await this.dispatch(name, args);
      response.writeHead(200).end(JSON.stringify(result));
    } catch (error) {
      const data = failure(error);
      const code = data.code === 'version_conflict' ? 409 : 400;
      response.writeHead(code).end(JSON.stringify(data));
    }
  }

  private async dispatch(name: string, args: Record<string, unknown>) {

    let result: unknown;

    if (name === 'local_open') {
      result = await reveal(this.hub.store, args);
    } else if (name === 'local_windows') {
      result = this.registry.list();
    } else if (name === 'local_reference') {
      result = await this.registry.ask(args);
    } else if (name.startsWith('local_')) {
      result = await this.execution.call(name, args);
    } else {
      if (name === 'hub_clear') {
        if (this.execution.hasActive()) {
          throw new HubFailure('请先确认正在运行的任务已经结束');
        }
      }

      result = await this.hub.call(name, args);
    }

    return result;
  }
}
