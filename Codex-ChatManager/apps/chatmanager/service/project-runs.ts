import { randomUUID } from 'node:crypto';
import { actionName, type ProjectIntent, type ProjectRun } from '../../../packages/chatmanager/project';
import { currentTurn } from '../../../packages/chatmanager/work';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { Change, Requirement, Session } from '../../../packages/chatmanager/records';
import { overlaps, pathKey, versions } from './files';
import { requiredSession, writable } from './context';
import { activity } from './lifecycle';
import type { Reservations } from './reservations';
import type { WorkspaceStore } from './store';
import type { Gate } from './dispatch';
import { prepareBuild, runBuild, type BuildPlan } from './project-checks';
import { previewPublication, publish, type Publication } from './publish';

export interface RunScope {
  project: string;

  book: string;

  session: string;

  root: string;
}

interface Plan {
  fingerprint: string;

  label: string;

  text: string;

  build?: BuildPlan;

  publication?: Publication;
}

interface Running extends RunScope {
  id: string;

  controller: AbortController;

  intent: ProjectIntent;
}

function publishing(intent: ProjectIntent) {

  return intent.action === 'commit' || intent.action === 'push';
}

function execution(book: Requirement, id: string) {

  const node = writable(book, id);

  if (node.stage !== '执行') {
    throw new Error('仅执行会话可编译、测试、提交或推送。');
  }

  if (node.holds.length) {
    throw new Error('此会话已暂停，请先处理暂停原因。');
  }

  if (currentTurn(node.turns)) {
    throw new Error('本轮尚未结束，请稍后再试。');
  }

  return node;
}

function taskUnderReview(book: Requirement, node: Session) {

  let code = '';

  for (const job of book.jobs) {
    if (job.owner === node.id) {
      if (job.status === '待验收') {
        code = job.task.code;
        break;
      }
    }
  }

  return code;
}

async function planFor(root: string, intent: ProjectIntent, signal: AbortSignal): Promise<Plan> {

  let plan: Plan;

  if (publishing(intent)) {
    const publication = await previewPublication(root, intent, signal);
    plan = { ...publication, publication };
  } else {
    const build = prepareBuild(root, intent);
    plan = { ...build, build };
  }

  return plan;
}

async function runApproved(item: Running, plan: Plan) {

  const signal = item.controller.signal;
  let output = '';

  if (plan.build) {
    output = await runBuild(plan.build, signal);
  } else if (plan.publication) {
    output = await publish(item.root, item.intent, plan.publication, signal);
  } else {
    throw new Error('没有可以执行的操作。');
  }

  return output;
}

function noteCheck(book: Requirement, node: Session, run: ProjectRun) {

  if (run.task) {
    if (run.action === 'build' || run.action === 'test') {
      for (const job of book.jobs) {
        if (job.task.code !== run.task) {
          continue;
        }

        if (job.owner !== node.id) {
          continue;
        }

        const attempt = job.attempts.at(-1);

        if (attempt) {
          const text = run.label + ' · ' + run.status;
          attempt.check = text;
          attempt.reviews.push(new Date().toISOString() + ' · ' + text);
        }
      }
    }
  }
}

// 跨窗口共享执行登记。确认凭证只保存在发起连接中，结果只存入对应会话。
export class ProjectRuns {
  private readonly running = new Map<string, Running>();

  private readonly gate: Gate;

  private readonly database: WorkspaceStore;

  private readonly reservations: Reservations;

  public constructor(gate: Gate, database: WorkspaceStore, reservations: Reservations) {

    this.gate = gate;
    this.database = database;
    this.reservations = reservations;
  }

  public busy() {

    return this.running.size > 0;
  }

  public locked(project: string) {

    let bLocked = false;
    let root = '';

    if (this.busy()) {
      try {
        root = this.database.resolveProject(project).path;
      } catch {
        // 历史项目的目录可能已被移动。仅阻止此项目派发，其他项目仍可继续。
        bLocked = true;
      }
    }

    if (root) {
      const key = pathKey(root);

      for (const item of this.running.values()) {
        if (overlaps(key, pathKey(item.root))) {
          bLocked = true;
          break;
        }
      }
    }

    return bLocked;
  }

  public checkChange(project: string, book: Requirement, command: Change) {

    if (this.locked(project)) {
      if (command.action === 'control') {
        if (command.operation !== 'pause') {
          throw new Error('请等待项目操作结束再处理任务。');
        }
      }

      for (const item of this.running.values()) {
        if (item.project !== project || item.book !== book.id) {
          continue;
        }

        if (['archive', 'trash'].includes(command.action)) {
          throw new Error('请先停止正在运行的项目操作。');
        }

        if (item.session === command.session) {
          if (['fork', 'ask', 'launch', 'configure'].includes(command.action)) {
            throw new Error('请等待本会话的项目操作结束。');
          }
        }
      }
    }
  }

  public async preview(scope: RunScope, intent: ProjectIntent, signal: AbortSignal) {

    this.check(scope, intent);
    return planFor(scope.root, intent, signal);
  }

  public start(scope: RunScope, intent: ProjectIntent, fingerprint: string, label: string, host: string) {

    const { book, node } = this.check(scope, intent);
    const item: Running = { ...scope, id: randomUUID(), intent, controller: new AbortController() };
    const record: ProjectRun = {
      id: item.id, action: intent.action, label, host, started: Date.now(), ended: 0,
      status: '运行中', output: '', task: taskUnderReview(book, node),
    };
    node.runs = [...(node.runs ?? []).slice(-9), record];
    activity(book);
    this.database.library.event(scope.project, book, node.id, host + ' · 单次确认' + actionName(intent.action));
    this.running.set(item.id, item);
    void this.execute(item, fingerprint);
    return item.id;
  }

  public cancel(scope: RunScope, id: string) {

    const item = this.running.get(id);

    if (!item) {
      throw new Error('操作已结束，请刷新。');
    }

    if (    item.project !== scope.project
        ||  item.book !== scope.book
        ||  item.session !== scope.session) {
      throw new Error('不能停止其他会话的操作。');
    }

    item.controller.abort();
  }

  public stopExpired() {

    for (const item of this.running.values()) {
      try {
        this.live(item);
      } catch {
        item.controller.abort();
      }
    }
  }

  public stopAll() {

    for (const item of this.running.values()) {
      item.controller.abort();
    }
  }

  private live(scope: RunScope) {

    if (!this.gate.available()) {
      throw new Error('后台停止派发。');
    }

    if (!scope.root) {
      throw new Error('独立项目未绑定目录，不能执行工程命令或操作 Git。');
    }

    if (this.database.resolveProject(scope.project).path !== scope.root) {
      throw new Error('项目目录已变化。');
    }

    const book = this.database.library.load(scope.project, scope.book);
    const node = execution(book, scope.session);
    return { book, node };
  }

  private check(scope: RunScope, intent: ProjectIntent) {

    const current = this.live(scope);

    if (this.locked(scope.project)) {
      throw new Error('当前项目已有编译、测试或 Git 操作，请等待结束。');
    }

    if (publishing(intent)) {
      this.reservations.checkBuild(scope.project, scope.root, current.book.id, '');

      if (intent.action === 'commit') {
        this.reservations.checkPublication(scope.root, versions(scope.root, intent.files));
      }
    } else {
      const task = taskUnderReview(current.book, current.node);
      this.reservations.checkBuild(scope.project, scope.root, current.book.id, task);
    }

    return current;
  }

  private async execute(item: Running, fingerprint: string) {

    const signal = item.controller.signal;
    let status = '成功';
    let output = '';

    try {
      const plan = await planFor(item.root, item.intent, signal);
      signal.throwIfAborted();
      this.live(item);

      if (plan.fingerprint !== fingerprint) {
        throw new Error('操作内容、项目文件、分支或远端已变化，未执行。请重新预览。');
      }

      if (item.intent.action === 'commit') {
        this.reservations.checkPublication(item.root, versions(item.root, item.intent.files));
      }

      output = await runApproved(item, plan);
    } catch (error) {
      status = signal.aborted ? '已中断' : '失败';
      output = errorText(error);
    }

    this.running.delete(item.id);

    try {
      this.finish(item, status, output);
      this.gate.notify();
    } catch (error) {
      this.gate.fault(error);
    }
  }

  private finish(item: Running, status: string, output: string) {

    const book = this.database.library.load(item.project, item.book);
    const node = requiredSession(book, item.session);
    const run = (node.runs ?? []).at(-1);

    if (!run || run.id !== item.id) {
      throw new Error('找不到操作回执，请核对工程状态。');
    }

    run.output = output.slice(-12000);
    run.status = status;
    run.ended = Date.now();
    noteCheck(book, node, run);
    activity(book);
    this.database.library.event(item.project, book, node.id, actionName(run.action) + ' · ' + status);
  }
}
