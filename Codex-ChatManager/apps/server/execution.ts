import { createHash, randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import { z } from 'zod';
import { Task } from '../../packages/codex-client/task';
import { CodexRpc, type JsonMap } from '../../packages/codex-client/rpc';
import { Store, HubFailure } from '../../packages/database/store';
import { Queries } from '../../packages/database/query';
import { blankSession, defaultQuery, type NativeSession } from '../../packages/protocol/types';
import { canonical } from '../../packages/session-reader/paths';
import { initialLive } from '../../packages/protocol/live';
import { nativeRow, object, string, validId } from '../../packages/session-reader/record';
import type { Options } from './options';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,191}$/);
const requestId = z.uuid();
const creation = z.strictObject({
  cwd: z.string().trim().min(1).max(2048), title: z.string().trim().min(1).max(110),
  requestId, fork: id.optional(),
});
const submission = z.strictObject({
  id, requestId, bResume: z.boolean().default(false), message: z.string().max(120000), expectedTurnId: z.string().max(200).default(''),
  mode: z.enum(['start', 'queue', 'steer']), model: z.string().max(180).default(''),
  effort: z.string().max(40).default(''), bWrite: z.boolean().default(false), bPlan: z.boolean().default(false),
  permission: z.enum(['read', 'write', 'restricted', 'full']).optional(),
  attachments: z.array(z.strictObject({
    name: z.string().min(1).max(4096), bImage: z.boolean(), body: z.string().max(7000000),
  })).max(8).default([]),
  skills: z.array(z.string().max(240)).max(12).default([]),
});
const session = z.strictObject({ id });
const confirmation = z.strictObject({
  id, key: z.string(), bAccept: z.boolean(), answers: z.record(z.string(), z.string().max(4000)).default({}),
});

export const executionSpecs = {
  local_state: session,
  local_caps: session,
  local_new: creation,
  local_resume: z.strictObject({ id, requestId }),
  local_release: session,
  local_send: submission,
  local_cancel: z.strictObject({ id, key: z.uuid() }),
  local_stop: z.strictObject({ id, expectedTurnId: z.string().min(1).max(200) }),
  local_answer: confirmation,
};

const permissions = { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' };

interface Invocation {
  fingerprint: string;

  result: string;
}

interface Candidate {
  cwd: string;

  nativeArchived: number;

  parent: string;

  owner: string;

  runtime: string;
}

function blockReason(row: Candidate) {

  let reason = '';

  if (!row) {
    reason = '会话已移动或尚未同步';
  } else if (row.owner) {
    reason = '会话由另一个 Hub 窗口控制，请在该窗口继续';
  } else if (row.nativeArchived) {
    reason = '请先在 Codex 中解除原会话的归档';
  } else if (row.parent) {
    reason = '子会话由上级任务管理，请在主会话继续';
  } else if (!row.cwd) {
    reason = '缺少工作目录，请先同步会话';
  } else if (['running', 'approval', 'input'].includes(row.runtime)) {
    reason = '原窗口的任务仍在进行，请等待该轮结束后再发送';
  }

  return reason;
}

function checkThread(thread: JsonMap, threadId: string, cwd: string) {

  if (thread.id !== threadId) {
    throw new HubFailure('会话标识不一致，已停止接入。');
  }

  if (object(thread.status).type === 'active') {
    throw new HubFailure('任务仍在运行，请回原窗口确认。');
  }

  if (canonical(string(thread.cwd)) !== canonical(cwd)) {
    throw new HubFailure('原会话的工作目录已变化，请重新同步后再发送。');
  }
}

async function checkPreviousTurn(client: CodexRpc, threadId: string, cwd: string) {

  const before = await client.request('thread/read', { threadId, includeTurns: false });
  checkThread(object(before.thread), threadId, cwd);
  const page = await client.request('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' });

  if (Array.isArray(page.data)) {
    if (object(page.data[0]).status === 'inProgress') {
      throw new HubFailure('原会话还有未结束的任务，请先在原窗口确认。');
    }
  } else {
    throw new HubFailure('无法确认上一轮状态，请先在原窗口确认。');
  }
}

export function verifyDirectory(path: string) {

  if (!isAbsolute(path)) {
    throw new HubFailure('请输入目录的绝对路径');
  }

  if (/^(?:\\\\|\/\/)/.test(path)) {
    throw new HubFailure('暂不支持网络目录');
  }

  if (!existsSync(path)) {
    throw new HubFailure('工作目录不存在');
  }

  if (!statSync(path).isDirectory()) {
    throw new HubFailure('请选择已有目录');
  }
}

export class Execution extends EventEmitter {
  private readonly store: Store;

  private readonly options: Options;

  private readonly owner = randomUUID();

  private readonly tasks = new Map<string, Task>();

  private readonly timer: NodeJS.Timeout;

  private client?: CodexRpc;

  private ready?: Promise<JsonMap>;

  private bConnecting = false;

  private bConnected = false;

  private bClosing = false;

  public constructor(store: Store, options: Options) {

    super();
    this.store = store;
    this.options = options;
    this.beat();
    this.timer = setInterval(this.beat.bind(this), 10000).unref();
  }

  public async call(name: string, raw: JsonMap): Promise<unknown> {

    let result: unknown = { ok: true };

    switch (name) {
      case 'local_state':
        result = this.state(session.parse(raw).id);
        break;

      case 'local_caps':
        result = await this.task(session.parse(raw).id).available;
        break;

      case 'local_release':
        await this.disconnect(session.parse(raw).id);
        break;

      case 'local_new':
      case 'local_resume':
      case 'local_send':
        result = await this.onceOnly(name, raw);
        break;

      case 'local_cancel': {
        const input = executionSpecs.local_cancel.parse(raw);
        this.task(input.id).cancel(input.key);
        break;
      }

      case 'local_stop': {
        const input = executionSpecs.local_stop.parse(raw);
        await this.task(input.id).stop(input.expectedTurnId);
        break;
      }

      case 'local_answer': {
        const input = confirmation.parse(raw);
        this.task(input.id).answer(input.key, input.bAccept, input.answers);
        break;
      }

      default:
        throw new HubFailure('不支持该执行操作');
    }

    return result;
  }

  public hasActive() {

    let bActive = false;

    for (const task of this.tasks.values()) {
      if (['running', 'approval', 'input', 'unknown'].includes(task.state().runtime)) {
        bActive = true;
        break;
      }
    }

    return bActive;
  }

  public async close() {

    if (this.bClosing) {
      return;
    }

    this.bClosing = true;
    clearInterval(this.timer);

    for (const task of this.tasks.values()) {
      task.detach();
    }

    if (this.client) {
      await this.client.close();
    }

    this.release();
  }

  private async onceOnly(name: string, raw: JsonMap) {

    const key = requestId.parse(raw.requestId);
    const fingerprint = createHash('sha256').update(JSON.stringify([name, raw])).digest('hex');
    const inserted = this.store.sql("INSERT OR IGNORE INTO execution_requests VALUES(?,?,'')").run(key, fingerprint);
    let target = '';

    if (inserted.changes === 0) {
      const prior = this.store.get<Invocation>('SELECT * FROM execution_requests WHERE requestId=?', key);

      if (prior.fingerprint !== fingerprint) {
        throw new HubFailure('请求标识已绑定其他内容');
      }

      if (!prior.result) {
        throw new HubFailure('先前请求未确认，请核对原任务，禁止重复提交。');
      }

      target = prior.result;
    } else {
      if (name === 'local_new') {
        target = await this.create(creation.parse(raw));
      } else if (name === 'local_resume') {
        target = await this.resume(executionSpecs.local_resume.parse(raw).id);
      } else {
        target = await this.submit(submission.parse(raw));
      }

      this.store.sql('UPDATE execution_requests SET result=? WHERE requestId=?').run(target, key);
    }

    return new Queries(this.store).list(defaultQuery(), target).sessions[0];
  }

  private async create(input: z.infer<typeof creation>) {

    let row: NativeSession;

    if (this.options.bDemo) {
      row = { ...blankSession(randomUUID()), title: input.title, cwd: input.cwd, source: 'Codex Hub', created: Date.now() };
      this.store.newThread(row, '');
    } else {
      verifyDirectory(input.cwd);
      const client = await this.connect();
      const args: JsonMap = { ...permissions, cwd: resolve(input.cwd) };
      let method = 'thread/start';

      if (input.fork) {
        this.store.requireSession(input.fork);
        args.threadId = input.fork;
        args.excludeTurns = true;
        method = 'thread/fork';
      }

      const response = await client.request(method, args, 30000);
      row = nativeRow(object(response.thread), false);

      if (!validId(row.id)) {
        throw new HubFailure('服务没有返回有效的会话标识');
      }

      if (row.id === input.fork) {
        throw new HubFailure('未生成独立分支，已停止接入');
      }

      row.title = input.title;
      row.source = 'Codex Hub';
      this.store.newThread(row, this.owner);
      this.attach(client, row.id, row.cwd, string(response.model));
    }

    this.emit('change');
    return row.id;
  }

  private async submit(input: z.infer<typeof submission>) {

    if (input.bResume) {
      if (input.mode !== 'start') {
        throw new HubFailure('请先连接原会话再操作正在运行的任务。');
      }

      if (!this.tasks.has(input.id)) {
        await this.resume(input.id);
      }
    }

    const task = this.task(input.id);
    await task.available;
    await task.submit(input);
    return input.id;
  }

  private async disconnect(threadId: string) {

    await this.task(threadId).unsubscribe();
    this.tasks.delete(threadId);
    this.store.transaction(this.dropClaim.bind(this, threadId));
    this.live(threadId);
    this.emit('change');
  }

  private dropClaim(threadId: string) {

    this.store.sql("UPDATE hub_threads SET owner='',heartbeat=0 WHERE id=? AND owner=?").run(threadId, this.owner);
    this.store.sql("UPDATE activity SET owner='' WHERE id=? AND owner=?").run(threadId, this.owner);
  }

  private candidate(threadId: string) {

    return this.store.get<Candidate>(`SELECT s.cwd,s.parent,s.nativeArchived,coalesce(h.owner,'') owner,
      coalesce(a.runtime,'unknown') runtime FROM sessions s LEFT JOIN hub_threads h ON h.id=s.id
      LEFT JOIN activity a ON a.id=s.id WHERE s.id=? AND s.available=1`, threadId);
  }

  private claim(threadId: string) {

    const candidate = this.candidate(threadId);
    const reason = blockReason(candidate);

    if (reason) {
      throw new HubFailure(reason);
    }

    const claimed = this.store.sql(`INSERT INTO hub_threads(id,owner,heartbeat) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,heartbeat=excluded.heartbeat WHERE owner=''`)
      .run(threadId, this.owner, Date.now());

    if (claimed.changes !== 1) {
      throw new HubFailure('其他窗口已接管此会话。');
    }

    return candidate.cwd;
  }

  private async resume(threadId: string) {

    if (!this.options.binary) {
      throw new HubFailure('当前模式只支持阅读历史会话。');
    }

    const cwd = this.store.transaction(this.claim.bind(this, threadId));

    try {
      verifyDirectory(cwd.replace(/^\\\\\\?\\(?=[a-z]:\\)/i, ''));
      const client = await this.connect();
      await checkPreviousTurn(client, threadId, cwd);
      const result = await client.request('thread/resume', { threadId, ...permissions, excludeTurns: true }, 30000);
      const resumed = object(result.thread);
      checkThread(resumed, threadId, cwd);
      this.attach(client, threadId, string(resumed.cwd), string(result.model));
    } catch (error) {
      this.store.transaction(this.dropClaim.bind(this, threadId));

      if (error instanceof HubFailure) {
        throw error;
      }

      throw new HubFailure('Codex 无法接续这条会话，请检查原记录、账号和本机 Codex 版本。没有新建分支或发送消息。');
    }

    return threadId;
  }

  private async connect(): Promise<CodexRpc> {

    if (this.bConnected) {
      if (this.client) {
        return this.client;
      }
    }

    if (!this.options.binary) {
      throw new HubFailure('当前仅启用了文件读取，请用完整模式启动');
    }

    if (!this.bConnecting) {
      this.bConnecting = true;
      this.client = new CodexRpc(this.options.binary, this.options.home, this.options.home);
      this.ready = this.client.initialize();
      this.client.once('disconnected', this.broken.bind(this));
    }

    try {
      await this.ready;
      this.bConnected = true;
      this.bConnecting = false;
    } catch {
      this.bConnecting = false;
      throw new HubFailure('无法连接 Codex App Server，请确认本机命令行可用。');
    }

    if (!this.client) {
      throw new HubFailure('执行器不可用');
    }

    return this.client;
  }

  private attach(client: CodexRpc, threadId: string, cwd: string, model: string) {

    const task = new Task(client, threadId, cwd, model);
    this.tasks.set(threadId, task);
    task.on('status', this.status.bind(this, threadId));
    task.on('update', this.live.bind(this, threadId));
    task.on('finished', this.finished.bind(this));
    this.status(threadId, 'idle');
  }

  private state(threadId: string) {

    const task = this.tasks.get(threadId);
    let result = initialLive();

    if (task) {
      result = task.state();
    } else if (this.options.binary) {
      const candidate = this.candidate(threadId);
      result.blocked = blockReason(candidate);
      result.bRecoverable = !result.blocked;

      if (candidate) {
        result.runtime = candidate.runtime;
      }
    }

    return result;
  }

  private task(threadId: string): Task {

    const task = this.tasks.get(threadId);

    if (!task) {
      throw new HubFailure('这条会话没有绑定到当前执行器，已保持只读。');
    }

    if (!this.store.get('SELECT 1 FROM hub_threads WHERE id=? AND owner=?', threadId, this.owner)) {
      task.detach();
      this.tasks.delete(threadId);
      throw new HubFailure('原执行连接已过期，请先确认任务归属。');
    }

    return task;
  }

  private live(threadId: string) {

    this.emit('live', threadId);
  }

  private status(threadId: string, runtime: string) {

    this.store.sql('INSERT OR REPLACE INTO activity VALUES(?,?,?,?)')
      .run(threadId, runtime, Date.now(), this.owner);
    this.emit('change');
  }

  private finished() {

    this.emit('finished');
  }

  private beat() {

    this.store.sql('UPDATE hub_threads SET heartbeat=? WHERE owner=?').run(Date.now(), this.owner);
    this.store.sql("UPDATE hub_threads SET owner='' WHERE heartbeat<? AND owner<>''").run(Date.now() - 45000);
    this.store.sql(`UPDATE activity SET runtime='unknown',owner='' WHERE owner<>'' AND id IN
      (SELECT id FROM hub_threads WHERE owner='')`).run();
  }

  private broken() {

    if (!this.bClosing) {
      this.bConnecting = false;
      this.bConnected = false;
      this.release();
      this.emit('change');
    }
  }

  private release() {

    for (const task of this.tasks.values()) {
      task.detach();
    }

    this.store.sql("UPDATE hub_threads SET owner='',heartbeat=0 WHERE owner=?").run(this.owner);
    this.store.sql(`UPDATE activity SET owner='',runtime=CASE WHEN runtime IN ('running','input','approval')
      THEN 'unknown' ELSE runtime END WHERE owner=?`).run(this.owner);
    this.tasks.clear();
  }
}
