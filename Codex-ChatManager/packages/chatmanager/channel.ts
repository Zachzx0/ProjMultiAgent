import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createConnection, type Socket } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { checkProof, dataDirectory, endpoint, proof, userKey } from './endpoint';
import { type Envelope, type View, idSchema, PROTOCOL } from './protocol';

interface Pending {
  result: PromiseWithResolvers<View>;

  timer: NodeJS.Timeout;
}

function launch(executable: string, runtime: string) {

  const child = spawn(executable, ['service.cjs'], {
    cwd: runtime, detached: true, windowsHide: true, stdio: 'ignore',
  });
  child.on('error', logFailure);
  child.unref();
}

function logFailure(error: Error) {

  console.error('ChatManager 无法启动本机后台', error.message);
}

function missingService(error: unknown) {

  const failure = error as NodeJS.ErrnoException;
  return failure.code === 'ENOENT' || failure.code === 'ECONNREFUSED';
}

export class Channel {
  public static async open(host: string, runtime: string, executable: string) {

    const directory = dataDirectory();
    const key = await userKey(directory);
    const address = endpoint(directory);
    let channel: Channel;
    let attempt = 0;

    do {
      channel = new Channel(address, key, host);

      try {
        await channel.opening.promise;
        break;
      } catch (error) {
        channel.close();

        if (!missingService(error)) {
          throw error;
        }

        if (attempt === 0) {
          launch(executable, runtime);
        }

        attempt += 1;
        await wait(100);
      }
    } while (attempt < 60);

    if (!channel.connected) {
      throw new Error('未连接到本机后台，请检查 Node.js 24 和数据目录。');
    }

    return channel;
  }

  private readonly key: Buffer;

  private readonly host: string;

  private readonly socket: Socket;

  private readonly nonce = randomUUID();

  private readonly opening = Promise.withResolvers<void>();

  private readonly pending = new Map<string, Pending>();

  private bConnected = false;

  private bClosed = false;

  private bChallengeSent = false;

  private challenge = '';

  private buffer = '';

  private constructor(address: string, key: Buffer, host: string) {

    this.key = key;
    this.host = host;
    this.socket = createConnection(address);
    this.socket.setEncoding('utf8');
    this.socket.setTimeout(6000, this.expire.bind(this));
    this.socket.on('data', this.receive.bind(this));
    this.socket.on('error', this.fail.bind(this));
    this.socket.on('close', this.disconnected.bind(this));
  }

  public get connected() {

    return this.bConnected;
  }

  public async request(input: object) {

    if (!this.bConnected) {
      throw new Error('本机后台连接已断开。');
    }

    const request = randomUUID();
    const result = Promise.withResolvers<View>();
    const timer = setTimeout(this.expire.bind(this), 8000);
    this.pending.set(request, { result, timer });
    this.socket.write(JSON.stringify({ request, input }) + '\n');
    return result.promise;
  }

  public close() {

    if (this.bClosed) {
      return;
    }

    this.bConnected = false;
    this.socket.destroy();
    this.bChallengeSent = false;
    this.bClosed = true;
  }

  private receive(chunk: string) {

    try {
      this.buffer += chunk;

      if (this.buffer.length > 8388608) {
        throw new Error('本机后台响应过大。');
      }

      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (this.bConnected) {
          this.reply(JSON.parse(line));
        } else {
          this.handshake(JSON.parse(line));
        }
      }
    } catch (error) {
      this.fail(error as Error);
    }
  }

  private handshake(packet: Record<string, string>) {

    if ('challenge' in packet) {
      if (this.bChallengeSent) {
        throw new Error('后台重复发起验证。');
      }

      const protocol = Number(packet.protocol);

      if (!Number.isSafeInteger(protocol)) {
        throw new Error('无法识别本机后台协议，请检查 ChatManager 的安装版本。');
      }

      if (protocol < PROTOCOL) {
        throw new Error(`旧后台仍在运行（协议 ${protocol}，此插件需要 ${PROTOCOL}）。请重载旧版 VS Code 窗口，关闭旧面板，等后台空闲 60 秒后重连。`);
      }

      if (protocol > PROTOCOL) {
        throw new Error(`此插件使用协议 ${PROTOCOL}，后台已升级到协议 ${protocol}。请更新 ChatManager 并重新打开。`);
      }

      this.challenge = idSchema.parse(packet.challenge) + this.nonce;
      const signature = proof(this.key, this.host, this.challenge);
      const hello = { signature, host: this.host, nonce: this.nonce, protocol: PROTOCOL };
      this.socket.write(JSON.stringify(hello) + '\n');
      this.bChallengeSent = true;
    } else {
      if (!this.bChallengeSent) {
        throw new Error('后台未发送握手请求。');
      }

      checkProof(this.key, 'server', this.challenge, packet.signature);
      this.socket.setTimeout(0);
      this.bConnected = true;
      this.opening.resolve();
    }
  }

  private reply(packet: Envelope) {

    const operation = this.pending.get(packet.request);

    if (operation) {
      this.pending.delete(packet.request);
      clearTimeout(operation.timer);

      if (packet.data) {
        operation.result.resolve(packet.data);
      } else {
        operation.result.reject(new Error(packet.error ?? '后台没有返回结果。'));
      }
    }
  }

  private expire() {

    this.fail(new Error('后台响应超时，请核对当前记录后再操作。'));
  }

  private disconnected() {

    this.fail(new Error('本机后台连接已结束。'));
  }

  private fail(error: Error) {

    this.close();
    this.opening.reject(error);

    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.result.reject(error);
    }

    this.pending.clear();
  }
}
