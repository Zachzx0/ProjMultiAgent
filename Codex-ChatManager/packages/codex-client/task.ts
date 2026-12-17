import { EventEmitter } from 'node:events';
import { initialLive, type Input, type Live } from '../protocol/live';
import { object, string } from '../session-reader/record';
import { HubFailure } from '../database/store';
import { Capabilities } from './capabilities';
import { type JsonMap, CodexRpc, RpcFailure } from './rpc';
import { Requests } from './requests';

export class Task extends EventEmitter {
  public readonly id: string;

  public readonly available: Promise<unknown>;

  private readonly client: CodexRpc;

  private readonly caps: Capabilities;

  private readonly requests: Requests;

  private readonly waiting: Input[] = [];

  private readonly live = initialLive();

  private readonly patches = new Map<string, string>();

  private readonly receive = this.event.bind(this);

  private readonly disconnect = this.lost.bind(this);

  private bRunning = false;

  private bConnected = true;

  private bInterrupted = false;

  private bReleasing = false;

  public constructor(client: CodexRpc, id: string, cwd: string, model: string) {

    super();
    this.client = client;
    this.id = id;
    this.live.bOwned = true;
    this.live.runtime = 'idle';
    this.caps = new Capabilities(client, model);
    this.requests = new Requests(client);
    this.client.on('message', this.receive);
    this.client.once('disconnected', this.disconnect);
    this.available = this.caps.load(cwd, id);
  }

  public state(): Live {

    const queue = [];

    for (const item of this.waiting) {
      queue.push({ key: item.requestId, preview: item.message.slice(0, 90) || '附件' });
    }

    return { ...this.live, queue, prompts: this.requests.list() };
  }

  public async submit(input: Input) {

    if (!this.bConnected) {
      throw new HubFailure('连接已中断，请核对原任务。');
    }

    if (this.bReleasing) {
      throw new HubFailure('正在断开会话，请稍后重试。');
    }

    if (input.mode === 'start') {
      if (this.bRunning) {
        throw new HubFailure('已有任务正在运行，请选择追加或排队。');
      }

      await this.run(input);
    } else {
      if (!this.bRunning) {
        throw new HubFailure('上一轮已结束，请确认后重新发送。');
      }

      if (!this.live.turnId || input.expectedTurnId !== this.live.turnId) {
        throw new HubFailure('当前轮次已变化，请先刷新。');
      }

      if (input.mode === 'steer') {
        this.caps.settings(input);
        await this.client.request('turn/steer', {
          threadId: this.id, expectedTurnId: input.expectedTurnId, clientUserMessageId: input.requestId,
          input: this.caps.inputs(input),
        });
      } else {
        if (this.waiting.length >= 10) {
          throw new HubFailure('等待队列已满');
        }

        this.caps.settings(input);
        this.caps.inputs(input);
        this.waiting.push(input);
        this.emit('update');
      }
    }
  }

  public cancel(key: string) {

    for (const [index, item] of this.waiting.entries()) {
      if (item.requestId === key) {
        this.waiting.splice(index, 1);
        this.emit('update');
        break;
      }
    }
  }

  public async stop(expected: string) {

    if (!this.bRunning) {
      throw new HubFailure('当前没有运行中的任务');
    }

    if (!expected || expected !== this.live.turnId) {
      throw new HubFailure('轮次已经变化');
    }

    this.bInterrupted = true;

    try {
      await this.client.request('turn/interrupt', { threadId: this.id, turnId: expected });
    } catch {
      this.bInterrupted = false;
      throw new HubFailure('没有收到停止确认，请核对该轮的运行状态。');
    }
  }

  public answer(key: string, bAccept: boolean, answers: Record<string, string>) {

    this.requests.resolve(key, bAccept, answers);
    this.pendingStatus();
  }

  public async unsubscribe() {

    if (this.bRunning || this.bReleasing) {
      throw new HubFailure('任务仍在运行或正在断开，请稍后重试。');
    }

    this.bReleasing = true;

    try {
      const result = await this.client.request('thread/unsubscribe', { threadId: this.id });

      if (!['unsubscribed', 'notLoaded', 'notSubscribed'].includes(string(result.status))) {
        throw new HubFailure('Codex 尚未确认断开会话。');
      }

      this.detach();
    } catch {
      this.bReleasing = false;
      throw new HubFailure('无法确认会话已断开，请核对原任务。');
    }
  }

  public detach() {

    this.client.off('message', this.receive);
    this.client.off('disconnected', this.disconnect);
    this.waiting.length = 0;
    this.bConnected = false;
  }

  private async run(request: Input) {

    const settings = this.caps.settings(request);
    const input = this.caps.inputs(request);
    this.bRunning = true;
    this.bInterrupted = false;
    this.live.issue = '';
    this.live.startedAt = Date.now();
    this.live.output = '';
    this.live.turnId = '';
    this.setRuntime('running');

    try {
      const result = await this.client.request('turn/start', {
        ...settings, threadId: this.id, clientUserMessageId: request.requestId, input,
      });

      if (this.bRunning) {
        this.live.turnId = string(object(result.turn).id);
      }
    } catch (error) {
      if (error instanceof RpcFailure) {
        this.bRunning = false;
        this.live.issue = 'Codex 拒绝了本次请求，请核对模型、附件和权限后重试。';
        this.setRuntime('error');
        throw new HubFailure(this.live.issue, 'rejected');
      }

      this.live.issue = '未收到执行确认，请检查原任务。为避免重复执行，已停止提交。';
      this.setRuntime('unknown');
      throw new HubFailure(this.live.issue, 'unconfirmed');
    }
  }

  private event(message: JsonMap) {

    const params = object(message.params);

    if (params.threadId === this.id) {
      if (message.id !== undefined) {
        const patch = this.patches.get(string(params.itemId)) ?? '';
        this.requests.receive(message, params, patch);
        this.pendingStatus();
      } else {
        this.notify(string(message.method), params);
      }
    }
  }

  private notify(method: string, params: JsonMap) {

    switch (method) {
      case 'turn/started':
        this.live.turnId = string(object(params.turn).id);
        this.bRunning = true;
        this.setRuntime('running');
        break;

      case 'item/agentMessage/delta':
        this.live.output += string(params.delta);
        this.emit('update');
        break;

      case 'thread/tokenUsage/updated': {
        const usage = object(params.tokenUsage);
        this.live.used = Number(object(usage.last).inputTokens ?? 0);
        this.live.context = Number(usage.modelContextWindow ?? 0);
        this.emit('update');
        break;
      }

      case 'item/started':
      case 'item/completed': {
        const item = object(params.item);

        if (item.type === 'fileChange') {
          this.patches.set(string(item.id), JSON.stringify(item.changes, null, 2));
        } else if (item.type === 'agentMessage') {
          if (item.text) {
            this.live.output = string(item.text);
            this.emit('update');
          }
        }

        break;
      }

      case 'serverRequest/resolved':
        this.requests.forget(params.requestId);
        this.pendingStatus();
        break;

      case 'turn/completed':
        this.complete(object(params.turn));
        break;
    }
  }

  private complete(turn: JsonMap) {

    this.live.turnId = '';
    this.requests.clear();
    this.patches.clear();
    this.bRunning = false;

    if (turn.status === 'completed') {
      // 页面在历史记录接上后隐藏最后一段回复，避免短回复在两次轮询间消失。
      this.setRuntime('idle');

      if (this.bInterrupted) {
        this.waiting.length = 0;
      } else {
        this.dequeue();
      }
    } else {
      this.waiting.length = 0;

      if (turn.status === 'interrupted') {
        this.live.issue = '任务已停止，未执行的排队消息已取消。';
        this.setRuntime('terminated');
      } else {
        this.live.issue = '执行失败，未重发。请核对模型、登录状态和工作目录。';
        this.setRuntime('error');
      }
    }

    this.emit('finished');
  }

  private dequeue() {

    const next = this.waiting.shift();

    if (next) {
      void this.run(next).catch(this.queueFailed.bind(this));
    }
  }

  private queueFailed() {

    this.waiting.length = 0;

    if (this.live.runtime !== 'error') {
      this.live.issue = '未收到排队请求的确认，已暂停。请核对原任务。';
      this.setRuntime('unknown');
    }
  }

  private lost() {

    if (this.bConnected) {
      this.bConnected = false;
      this.live.bOwned = false;
      this.live.issue = '连接中断，请核对原任务。待执行消息不会自动重发。';
      this.waiting.length = 0;
      this.requests.clear();
      this.setRuntime('unknown');
    }
  }

  private pendingStatus() {

    const pending = this.requests.list();
    let status = this.bRunning ? 'running' : 'idle';

    if (pending.length) {
      status = pending[0].kind;
    }

    this.setRuntime(status);
  }

  private setRuntime(status: string) {

    this.live.runtime = status;
    this.emit('status', status);
    this.emit('update');
  }
}
