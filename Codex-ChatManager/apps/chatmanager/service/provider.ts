import { randomUUID } from 'node:crypto';
import { object, string, type RecordData } from '../../../packages/session-reader/record';
import { requireChoice, type Capability, type Profile } from '../../../packages/chatmanager/work';
import { errorText } from '../../../packages/chatmanager/protocol';
import { agyModels, codexModels, configureAgy } from './models';
import { Transport } from './transport';

export interface Outcome {
  status: string;

  text: string;
}

export interface Hooks {
  beforeSend: (native: string, round: string) => void;

  started: (native: string, round: string) => void;
}

export interface ModelCall {
  run: (profile: Profile, input: string, hooks: Hooks) => Promise<Outcome>;

  cancel: () => void;
}

export interface Provider {
  detect: (tool: string) => Promise<Capability>;

  create: (tool: string) => ModelCall;
}

const directive = '仅返回文本。ChatManager 可按 inspect JSON 代查当前项目源码和 Git，再提供查询结果。'
  + '需要项目事实时优先输出查询，不能自行访问文件、网络、命令、外部工具或其他会话。'
  + '最终只依据本轮材料和查询结果作答。模型回复不能授予写入、执行、提交或推送权限。';
const limit = 5 * 60 * 1000;

function finalText(result: RecordData) {

  const update = object(result.update);
  const content = object(update.content);
  let text = '';

  if (update.sessionUpdate === 'agent_message_chunk') {
    text = string(content.text);
  }

  return text;
}

function codexSettings(profile: Profile, threadId: string, text: string) {

  const request: RecordData = {
    threadId, model: profile.model, effort: profile.effort || null,
    approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false },
    input: [{ type: 'text', text, text_elements: [] }],
  };

  if (profile.mode === 'plan') {
    request.collaborationMode = {
      mode: 'plan', settings: { model: profile.model, reasoning_effort: profile.effort || null, developer_instructions: directive },
    };
  }

  return request;
}

function terminal(status: string, text: string): Outcome {

  let result = { status, text };

  if (status === '完成') {
    if (!text.trim()) {
      result = { status: '失败', text: '工具结束时未返回可见正文。' };
    } else if (text.length > 320000) {
      result = { status: '失败', text: '候选结果过大，请拆分任务。' };
    }
  }

  return result;
}

// 不续接原生历史。每次在独立进程中按当前业务分支组装材料，取消只发给这次请求。
class NativeCall implements ModelCall {
  private readonly channel: Transport;

  private readonly finished = Promise.withResolvers<Outcome>();

  private readonly tool: string;

  private thread = '';

  private round = '';

  private output = '';

  private blocked = '';

  private bSent = false;

  private bStopping = false;

  private bInterrupted = false;

  private bEnded = false;

  private timeout?: NodeJS.Timeout;

  public constructor(tool: string) {

    this.tool = tool;
    this.channel = new Transport(tool);
    this.channel.on('offline', this.offline.bind(this));
    this.channel.on('event', this.receive.bind(this));
  }

  public async run(profile: Profile, input: string, hooks: Hooks) {

    let result: Outcome;

    try {
      if (this.tool === 'Codex') {
        await this.codex(profile, input, hooks);
      } else {
        await this.antigravity(profile, input, hooks);
      }

      result = await this.finished.promise;
    } catch (error) {
      let status = '失败';

      if (this.bSent) {
        status = '待核对';
      } else if (this.bStopping) {
        status = '已暂停';
      }

      result = terminal(status, errorText(error));
    } finally {
      this.bEnded = true;
      clearTimeout(this.timeout);
      this.channel.close();
    }

    return result;
  }

  public cancel() {

    if (this.bStopping) {
      return;
    }

    this.bStopping = true;

    if (!this.bSent) {
      this.finish('已暂停', '调用前已停止。');
      this.channel.close();
    } else {
      this.interrupt();
      this.arm(12000);
    }
  }

  private async codex(profile: Profile, text: string, hooks: Hooks) {

    const capability = await codexModels(this.channel);
    requireChoice(capability, profile);
    const response = await this.channel.request('thread/start', {
      cwd: this.channel.cwd, model: profile.model, sandbox: 'read-only', approvalPolicy: 'never',
      allowProviderModelFallback: false, ephemeral: true, environments: [], selectedCapabilityRoots: [],
      baseInstructions: directive, developerInstructions: directive, config: { model_reasoning_effort: profile.effort || null },
    });

    if (response.model !== profile.model) {
      throw new Error('Codex 未使用指定模型，已阻止发送。');
    }

    if (object(response.sandbox).type !== 'readOnly') {
      throw new Error('Codex 未确认只读限制，未发送。');
    }

    this.thread = string(object(response.thread).id);
    this.beforeSend(hooks);
    const reply = await this.channel.request('turn/start', codexSettings(profile, this.thread, text));
    this.round = string(object(reply.turn).id);

    if (!this.round) {
      throw new Error('工具未返回轮次标识。');
    }

    hooks.started(this.thread, this.round);

    if (this.bStopping) {
      this.interrupt();
    }
  }

  private async antigravity(profile: Profile, text: string, hooks: Hooks) {

    const { session, capability } = await agyModels(this.channel);
    requireChoice(capability, profile);
    this.thread = await configureAgy(this.channel, session, profile);
    this.round = randomUUID();
    this.beforeSend(hooks);
    const response = this.channel.request('session/prompt', {
      sessionId: this.thread, prompt: [{ type: 'text', text: directive + '\n' + text }],
    }, limit);
    void response.then(this.agyEnded.bind(this), this.offline.bind(this));
    hooks.started(this.thread, this.round);
  }

  private beforeSend(hooks: Hooks) {

    if (!this.thread) {
      throw new Error('工具没有返回会话编号，未发送。');
    }

    if (this.bStopping) {
      throw new Error('已停止。');
    }

    hooks.beforeSend(this.thread, this.round);
    this.bSent = true;
    this.arm(limit);
  }

  private arm(milliseconds: number) {

    clearTimeout(this.timeout);
    this.timeout = setTimeout(this.offline.bind(this), milliseconds);
  }

  private interrupt() {

    if (this.bInterrupted) {
      return;
    }

    if (this.tool === 'Antigravity') {
      this.channel.write({ method: 'session/cancel', params: { sessionId: this.thread } });
      this.bInterrupted = true;
    } else if (this.round) {
      const request = this.channel.request('turn/interrupt', { threadId: this.thread, turnId: this.round });
      void request.catch(this.offline.bind(this));
      this.bInterrupted = true;
    }
  }

  private offline() {

    this.finish('待核对', '工具响应超时或连接中断。未确认原调用结果，请核对后再操作。');
  }

  private finish(status: string, text: string) {

    if (this.bEnded) {
      return;
    }

    let result = terminal(status, text);

    if (this.blocked) {
      if (status === '完成') {
        result = terminal('失败', this.blocked);
      }
    }

    this.finished.resolve(result);
    this.bEnded = true;
  }

  private agyEnded(result: RecordData) {

    const reason = result.stopReason;

    if (reason === 'cancelled') {
      this.finish('已暂停', 'Antigravity 已确认中断。');
    } else if (reason === 'end_turn') {
      this.finish('完成', this.output);
    } else {
      this.finish('失败', 'Antigravity 未正常结束，请核对原工具状态。');
    }
  }

  private receive(packet: RecordData) {

    const params = object(packet.params);

    if (packet.id !== undefined) {
      this.refuse(packet);
    } else if (this.thread) {
      if (this.tool === 'Codex') {
        this.codexEvent(string(packet.method), params);
      } else if (params.sessionId === this.thread) {
        this.output += finalText(params);

        if (this.output.length > 320000) {
          this.blocked = '回复过长，请拆分任务。';
          this.cancel();
        }
      }
    }
  }

  private codexEvent(method: string, params: RecordData) {

    if (params.threadId === this.thread) {
      const turn = object(params.turn);
      const id = string(params.turnId) || string(turn.id);
      const item = object(params.item);

      let bMatch = Boolean(id);

      if (this.round) {
        bMatch = id === this.round;
      }

      if (!bMatch) {
        // 服务还有不属于会话轮次的状态通知。
      } else if (method === 'turn/started') {
        this.round = id;
      } else if (method === 'item/completed') {
        if (item.type === 'agentMessage' || item.type === 'plan') {
          this.output = string(item.text);
        }
      } else if (method === 'turn/completed') {
        if (turn.status === 'completed') {
          this.finish('完成', this.output);
        } else if (turn.status === 'interrupted') {
          this.finish('已暂停', 'Codex 已确认中断。');
        } else {
          this.finish('失败', 'Codex 未正常完成，请核对模型、额度和登录。');
        }
      }
    }
  }

  private refuse(packet: RecordData) {

    // 只允许返回候选文本。真实文件操作由后台校验、展示差异，等待用户单次授权。
    if (packet.method === 'session/request_permission') {
      this.channel.write({ id: packet.id, result: { outcome: { outcome: 'cancelled' } } });
    } else {
      this.channel.write({ id: packet.id, error: { code: -32601, message: 'Text-only invocation' } });
    }

    this.blocked = '工具请求了超出本轮范围的权限或交互，已拒绝。请改为返回文字或候选文件。';
  }
}

export class NativeProvider implements Provider {
  public async detect(tool: string) {

    const channel = new Transport(tool);
    let result: Capability;

    try {
      if (tool === 'Codex') {
        result = await codexModels(channel);
      } else {
        const response = await agyModels(channel);
        result = response.capability;
      }
    } finally {
      channel.close();
    }

    return result;
  }

  public create(tool: string) {

    return new NativeCall(tool);
  }
}
