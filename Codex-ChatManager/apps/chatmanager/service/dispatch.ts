import type { Requirement, Session } from '../../../packages/chatmanager/records';
import { currentTurn, ownedBy, type Job, type Turn } from '../../../packages/chatmanager/work';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { WorkspaceStore } from './store';
import type { Stored } from './library';
import { requiredSession, writable } from './context';
import { activity } from './lifecycle';
import { attemptFor, ownJob, requestStop, reserve } from './tasks';
import { allowDispatch, jobReady, needsVersionCheck, type Reservations } from './reservations';
import { applyFiles, requireFresh } from './files';
import { executionInput, chatInput } from './materials';
import { finishCall } from './outcomes';
import type { Hooks, ModelCall, Outcome, Provider } from './provider';
import { projectPrompt, requestedQueries, queryEvidence } from './inspection';
import type { Inspection } from '../../../packages/chatmanager/project';

interface Ticket {
  project: string;

  book: string;

  node: string;

  id: string;
}

interface InFlight extends Ticket {
  call: ModelCall;

  controller: AbortController;
}

export interface Gate {
  available: () => boolean;

  locked: (project: string) => boolean;

  notify: () => void;

  fault: (error: unknown) => void;
}

function ticket(project: string, book: Requirement, node: Session, turn: Turn): Ticket {

  return { project, book: book.id, node: node.id, id: turn.id };
}

function active(book: Requirement, item: Ticket) {

  const node = requiredSession(book, item.node);
  const turn = currentTurn(node.turns);

  if (!turn || turn.id !== item.id) {
    throw new Error('轮次已过期。');
  }

  return { node, turn };
}

export class Dispatcher {
  private readonly database: WorkspaceStore;

  private readonly reservations: Reservations;

  private readonly gate: Gate;

  private readonly provider: Provider;

  private readonly running = new Map<string, InFlight>();

  public constructor(database: WorkspaceStore, reservations: Reservations, gate: Gate, provider: Provider) {

    this.database = database;
    this.reservations = reservations;
    this.gate = gate;
    this.provider = provider;
  }

  public stopAll() {

    for (const item of this.running.values()) {
      item.controller.abort();
      item.call.cancel();
    }
  }

  public progress(row: Stored) {

    const { project, book } = row;
    const ready: Ticket[] = [];

    for (const node of book.sessions) {
      const turn = currentTurn(node.turns);

      if (turn) {
        const next = ticket(project, book, node, turn);
        this.processTurn(next, turn, ready);
      } else if (this.gate.available()) {
        if (node.stage === '执行') {
          if (!this.gate.locked(project)) {
            this.processQueue(project, book, node, ready);
          }
        }
      }
    }

    // 同一需求的预约全部保存后才启动工具，避免同步回执被后续的旧快照覆盖。
    for (const item of ready) {
      this.start(item);
    }
  }

  public pauseChangedFiles(row: Stored) {

    const { project, book } = row;

    for (const job of book.jobs) {
      if (!needsVersionCheck(job)) {
        continue;
      }

      try {
        const root = this.database.resolveProject(project).path;
        requireFresh(root, job.scope, job.baseline);
      } catch (error) {
        const node = requiredSession(book, job.owner);
        job.reason = errorText(error);

        if (job.status === '执行中') {
          requestStop(node, job);
        } else {
          if (job.status === '等待授权') {
            const attempt = attemptFor(job);
            attempt.approval = '文件版本已变化，旧候选已撤销';
            attempt.approvalTime = Date.now();
          }

          if (!job.bUnreviewed) {
            job.protectedFiles = [];
          }

          job.status = '待复核';
        }

        this.save(project, book, node, job.task.code + ' · 文件版本变化，已暂停');
      }
    }
  }

  private processTurn(item: Ticket, turn: Turn, ready: Ticket[]) {

    const current = this.running.get(item.id);

    if (turn.status === '正在暂停') {
      if (current) {
        current.controller.abort();
        current.call.cancel();
      } else {
        setImmediate(this.finish.bind(this), item, { status: '已暂停', text: '调用发出前已停止。' });
      }
    } else if (turn.status === '准备中') {
      if (!current) {
        ready.push(item);
      }
    }
  }

  private processQueue(project: string, book: Requirement, node: Session, ready: Ticket[]) {

    const owned = book.jobs.filter(ownedBy.bind(null, node.id));

    for (const job of owned) {
      if (job.status === '写入中') {
        this.write(project, book, node, job);
      }
    }

    if (allowDispatch(book, node)) {
      for (const job of owned) {
        if (jobReady(book, job)) {
          const root = this.database.resolveProject(project).path;
          const result = this.reservations.assess(project, root, book, job);

          if (result.bReady) {
            const turn = reserve(node, job);
            this.save(project, book, node, job.task.code + ' · 已预约文件');
            this.reservations.add(project, book.id, job);
            ready.push(ticket(project, book, node, turn));
            break;
          }

          if (result.bChanged) {
            this.save(project, book, node, job.task.code + ' · ' + job.status);

            if (job.status === '待复核') {
              break;
            }
          }
        }
      }
    }
  }

  private write(project: string, book: Requirement, node: Session, job: Job) {

    const attempt = attemptFor(job);
    const evidence = this.database.library.evidence(project, book.id, attempt.evidence);

    try {
      const root = this.database.resolveProject(project).path;
      writable(book, node.id);

      if (job.holds.length || node.holds.length) {
        throw new Error('暂停期间不能写入。');
      }

      this.reservations.checkBuffers(job.baseline);
      requireFresh(root, job.scope, job.baseline);
      job.bUnreviewed = true;
      const after = applyFiles(root, job, evidence);
      attempt.after = after;
      attempt.check = '已核对写入内容 · 未运行工程测试';
      job.baseline = after;
      job.protectedFiles = after;
      job.status = '待验收';
    } catch (error) {
      job.status = '待核对';
      job.reason = errorText(error);
    }

    this.save(project, book, node, job.task.code + ' · ' + job.status);
  }

  private save(project: string, book: Requirement, node: Session, text: string) {

    activity(book);
    this.database.library.event(project, book, node.id, text);
  }

  private start(item: Ticket) {

    if (!this.gate.available()) {
      setImmediate(this.finish.bind(this), item, { status: '已暂停', text: '后台停止派发，未发起调用。' });
    } else {
      void this.invoke(item);
    }
  }

  private async invoke(item: Ticket) {

    let result: Outcome;
    const controller = new AbortController();

    try {
      const book = this.database.library.load(item.project, item.book);
      const { node, turn } = active(book, item);
      const input = this.input(item.project, book, node, turn);
      result = await this.answer(item, turn, input, controller);
    } catch (error) {
      if (controller.signal.aborted) {
        result = { status: '已暂停', text: '项目查询已停止。' };
      } else {
        result = { status: '失败', text: errorText(error) };
      }
    }

    await Promise.resolve();
    this.running.delete(item.id);
    this.finish(item, result);
  }

  // 读取材料与生成答案属于同一业务轮次。每次调用独立，不把工具历史接到其他会话。
  private async answer(item: Ticket, turn: Turn, input: string, controller: AbortController) {

    const evidence: string[] = [];
    const profile = turn.profile;
    const bHasRoot = Boolean(this.database.resolveProject(item.project).path);
    let result: Outcome;

    for (;;) {
      controller.signal.throwIfAborted();

      const bFinal = evidence.length >= 12 || evidence.join('').length >= 48000;

      const call = this.provider.create(profile.tool);
      const hooks: Hooks = {
        beforeSend: this.beforeSend.bind(this, item, evidence.length > 0), started: this.started.bind(this, item),
      };
      this.running.set(item.id, { ...item, call, controller });

      let prompt = '独立项目未绑定目录。仅根据提供的材料回复，不能查询文件、操作 Git 或执行工程命令。\n' + input;

      if (bHasRoot) {
        prompt = projectPrompt(input, evidence, bFinal);
      }

      result = await call.run(profile, prompt, hooks);

      if (result.status !== '完成') {
        break;
      }

      const queries = requestedQueries(result.text);

      if (!queries.length) {
        break;
      }

      if (!bHasRoot) {
        throw new Error('独立项目未绑定目录，不能查询文件或 Git。');
      }

      if (bFinal) {
        throw new Error('已达到本轮项目查询上限，请缩小范围再试。');
      }

      await this.inspect(item, queries, controller.signal, evidence);
    }

    return result;
  }

  private async inspect(item: Ticket, queries: Inspection[], signal: AbortSignal, evidence: string[]) {

    for (const query of queries) {
      signal.throwIfAborted();

      if (evidence.length >= 12 || evidence.join('').length >= 48000) {
        break;
      }

      const book = this.database.library.load(item.project, item.book);
      const { node, turn } = active(book, item);
      writable(book, node.id);

      if (turn.status !== '运行中') {
        throw new Error('会话已停止，不能继续查询。');
      }

      const root = this.database.resolveProject(item.project).path;

      if (!root) {
        throw new Error('独立项目未绑定目录，不能查询文件或 Git。');
      }

      turn.inspections ??= [];
      turn.inspections.push([query.kind, query.path, query.text].filter(Boolean).join(' '));
      this.save(item.project, book, node, '查询项目 · ' + query.kind);
      evidence.push(await queryEvidence(root, query, signal));
    }
  }

  private input(project: string, book: Requirement, node: Session, turn: Turn) {

    const root = this.database.resolveProject(project).path;
    let data = '';

    if (turn.code) {
      const job = ownJob(book, node, turn.code);
      this.reservations.checkBuffers(job.baseline);
      requireFresh(root, job.scope, job.baseline);
      data = executionInput(root, book, job);
    } else {
      data = chatInput(book, node, turn.source);
    }

    return data;
  }

  private beforeSend(item: Ticket, bFollowUp: boolean, native: string, round: string) {

    if (!this.gate.available()) {
      throw new Error('后台停止派发，未发起调用。');
    }

    const book = this.database.library.load(item.project, item.book);
    const { node, turn } = active(book, item);
    writable(book, node.id);

    const expected = bFollowUp ? '运行中' : '准备中';

    if (turn.status !== expected) {
      throw new Error('请求已暂停或过期。');
    }

    const project = this.database.resolveProject(item.project);

    if (turn.code) {
      const job = ownJob(book, node, turn.code);
      this.reservations.checkBuffers(job.baseline);
      requireFresh(project.path, job.scope, job.baseline);
    }

    turn.native = native;
    turn.round = round;
    turn.sent = Date.now();
    turn.bDispatched = true;
    turn.status = '运行中';
    this.save(item.project, book, node, turn.profile.tool + ' · 发起调用');
  }

  private started(item: Ticket, native: string, round: string) {

    const book = this.database.library.load(item.project, item.book);
    const { node, turn } = active(book, item);

    if (turn.native !== native) {
      throw new Error('工具会话与请求不一致。');
    }

    if (!turn.round) {
      turn.round = round;
      this.save(item.project, book, node, '工具已返回轮次编号');
    }
  }

  private finish(item: Ticket, result: Outcome) {

    try {
      const book = this.database.library.load(item.project, item.book);
      const node = requiredSession(book, item.node);
      const turn = currentTurn(node.turns);

      if (turn) {
        if (turn.id === item.id) {
          let root = '';
          let outcome = result;

          try {
            root = this.database.resolveProject(item.project).path;
          } catch {
            outcome = { status: '待核对', text: '项目路径已被替换，无法确认工作区状态。' };
          }

          const evidence = finishCall(book, node, turn, outcome, root);
          activity(book);
          const label = [turn.profile.tool, turn.code, turn.status].filter(Boolean).join(' · ');
          this.database.library.event(item.project, book, node.id, label, evidence);
          this.gate.notify();
        }
      }
    } catch (error) {
      this.gate.fault(error);
    }
  }
}
