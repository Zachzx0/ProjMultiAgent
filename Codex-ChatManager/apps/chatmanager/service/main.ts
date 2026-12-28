import { randomUUID } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { checkProof, dataDirectory, endpoint, proof, userKey } from '../../../packages/chatmanager/endpoint';
import { DESKTOP, EDITOR, errorText, idSchema, PROTOCOL, type Envelope } from '../../../packages/chatmanager/protocol';
import { Projects } from './projects';
import { WorkspaceStore } from './store';

const greeting = z.strictObject({
  protocol: z.literal(PROTOCOL),
  host: z.enum([EDITOR, DESKTOP]),
  nonce: idSchema,
  signature: z.string().length(64),
});

const request = z.strictObject({ request: idSchema, input: z.record(z.string(), z.unknown()) });
const directory = dataDirectory();
const address = endpoint(directory);
const lock = new DatabaseSync(join(directory, 'owner.sqlite'));
const live = new Set<Socket>();
const server = createServer(acceptConnection);
let projects: Projects;
let database: WorkspaceStore;
let key: Buffer;
let idle: NodeJS.Timeout;
let bListening = false;

class Peer {
  private readonly socket: Socket;

  private readonly connection = randomUUID();

  private readonly challenge = randomUUID();

  private host = '';

  private buffer = '';

  private bVerified = false;

  public constructor(socket: Socket) {

    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setTimeout(5000, socket.destroy.bind(socket));
    socket.on('error', this.disconnect.bind(this));
    socket.on('close', this.release.bind(this));
    socket.on('data', this.receive.bind(this));
    socket.write(JSON.stringify({ protocol: PROTOCOL, challenge: this.challenge }) + '\n');
  }

  private disconnect() {

    this.socket.destroy();
  }

  private receive(chunk: string) {

    this.buffer += chunk;

    if (this.buffer.length > 131072) {
      this.disconnect();
    } else {
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';

      for (const line of lines) {
        try {
          this.read(JSON.parse(line));
        } catch {
          this.disconnect();
          break;
        }
      }
    }
  }

  private read(packet: unknown) {

    if (this.bVerified) {
      const { request: id, input } = request.parse(packet);
      const response: Envelope = { request: id };

      try {
        response.data = projects.handle(this.connection, this.host, input);
      } catch (error) {
        response.error = errorText(error);
      }

      this.socket.write(JSON.stringify(response) + '\n');
    } else {
      const client = greeting.parse(packet);
      const challenge = this.challenge + client.nonce;
      checkProof(key, client.host, challenge, client.signature);
      this.host = client.host;
      this.socket.setTimeout(0);
      this.socket.write(JSON.stringify({ signature: proof(key, 'server', challenge) }) + '\n');
      this.bVerified = true;
    }
  }

  private release() {

    this.bVerified = false;

    try {
      projects.leave(this.connection, '连接关闭');
    } catch (error) {
      // 在线计数已经释放。断开记录写入失败时，其他项目仍应能继续使用后台。
      console.error('ChatManager 无法保存断开记录', errorText(error));
    }

    live.delete(this.socket);

    if (live.size === 0) {
      scheduleShutdown();
    }
  }
}

function acceptConnection(socket: Socket) {

  clearTimeout(idle);
  live.add(socket);
  new Peer(socket);
}

function scheduleShutdown() {

  clearTimeout(idle);

  if (live.size === 0) {
    if (!projects.hasPendingWork()) {
      idle = setTimeout(stopService, 5 * 60 * 1000);
    }
  }
}

function stopService() {

  if (live.size === 0) {
    if (!projects.hasPendingWork()) {
      server.close(closeDatabase);
    }
  }
}

function closeDatabase() {

  database.close();
  lock.close();
  bListening = false;
}

function ready() {

  bListening = true;
  scheduleShutdown();
}

async function startService() {

  if (bListening) {
    return;
  }

  // 操作系统在进程退出时释放此事务，无需猜测锁文件是否过期。
  lock.exec('BEGIN EXCLUSIVE');
  key = await userKey(directory);
  database = new WorkspaceStore(directory);
  projects = new Projects(database);
  projects.onProgress(scheduleShutdown);

  if (process.platform !== 'win32') {
    rmSync(address, { force: true });
  }

  server.once('error', failStartup);
  server.listen(address, ready);
}

function failStartup(error: unknown) {

  console.error(errorText(error));
  process.exitCode = 1;
}

void startService().catch(failStartup);
