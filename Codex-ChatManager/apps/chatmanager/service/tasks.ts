import { randomUUID } from 'node:crypto';
import { type Change, type Requirement, type Session, type Task, matchesId, stateOf } from '../../../packages/chatmanager/records';
import {
  byCode, currentTurn, ownedBy, type Job, type Attempt, type Turn, type Profile,
} from '../../../packages/chatmanager/work';
import { requiredSession, writable } from './context';
import { fileList, versions } from './files';
import { confirmedLinks } from './plans';

export function profileOf(node: Session) {

  if (!node.profile) {
    throw new Error('请先选择本会话的工具、模型和推理强度。');
  }

  return node.profile;
}

export function jobFor(book: Requirement, code: string) {

  const job = book.jobs.find(byCode.bind(null, code));

  if (!job) {
    throw new Error('未找到已获授权的任务。');
  }

  return job;
}

export function attemptFor(job: Job) {

  const attempt = job.attempts.at(-1);

  if (!attempt) {
    throw new Error('任务尚未开始。');
  }

  return attempt;
}

export function ownJob(book: Requirement, node: Session, code: string) {

  const job = jobFor(book, code);

  if (job.owner !== node.id) {
    throw new Error('任务已由其他会话负责。');
  }

  return job;
}

export function unhold(items: string[], name: string) {

  const index = items.indexOf(name);

  if (index >= 0) {
    items.splice(index, 1);
  }
}

export function hold(items: string[], name: string) {

  if (!items.includes(name)) {
    items.push(name);
  }
}

export function takeCodes(command: Change) {

  const codes = command.codes || [];

  if (!codes.length || new Set(codes).size !== codes.length) {
    throw new Error('请勾选未重复的任务。');
  }

  return codes;
}

function latestTask(book: Requirement, code: string) {

  let found;

  for (const node of book.sessions) {
    for (const version of [...node.confirmed].reverse()) {
      for (const task of version.tasks) {
        if (task.code === code) {
          found = { plan: node.id, basis: version.version, task };
          break;
        }
      }

      if (found) {
        break;
      }
    }

    if (found) {
      break;
    }
  }

  if (!found) {
    throw new Error(code + ' 尚未确认。请先回到计划确认内容和范围。');
  }

  const source = writable(book, found.plan);
  const frozen = source.confirmed[found.basis - 1];

  for (const decision of confirmedLinks(book, source, found.task)) {
    const old = (frozen.decisions ?? []).find(matchesId.bind(null, decision.id));

    if (    !old
        ||  old.time !== decision.time
        ||  old.text !== decision.text) {
      throw new Error(code + ' 关联的决定已变更，请重新确认计划。');
    }
  }

  return found;
}

export function checkJobGraph(book: Requirement) {

  const dependencies = new Map<string, string[]>();

  for (const node of book.sessions) {
    if (stateOf(book, node.id) === 'live') {
      for (const task of node.plan.tasks) {
        dependencies.set(task.code, task.needs);
      }
    }
  }

  for (const job of book.jobs) {
    dependencies.set(job.task.code, job.task.needs);
  }

  for (const job of book.jobs) {
    const remaining = [...job.task.needs];
    const seen = new Set<string>();

    for (const code of remaining) {
      if (code === job.task.code) {
        throw new Error('执行版本的任务依赖存在循环，请重新确认。');
      }

      if (seen.has(code)) {
        continue;
      }

      const children = dependencies.get(code);

      if (!children) {
        throw new Error('任务引用了当前需求外或不可用的计划。');
      }

      seen.add(code);
      remaining.push(...children);
    }
  }
}

function createJob(root: string, owner: Session, task: Task, origin: string, basis: number, author: string, bExclusive: boolean): Job {

  if (!task.acceptance.trim()) {
    throw new Error(task.code + ' 缺少验收条件，请在计划中补充。');
  }

  const scope = fileList(task.files);
  const baseline = versions(root, scope);

  return {
    owner: owner.id, task: structuredClone(task), origin, basis, author, granted: Date.now(),
    scope, baseline, status: '待执行', reason: '', protectedFiles: [], attempts: [], holds: [],
    instruction: '', transfer: '', requested: [], bExclusive, bUnreviewed: false, bReviewExisting: false,
  };
}

export function authorize(root: string, book: Requirement, node: Session, command: Change, host: string) {

  if (!root) {
    throw new Error('独立项目未绑定目录，不能执行文件任务。');
  }

  if (node.stage !== '执行') {
    throw new Error('请选择执行会话。');
  }

  profileOf(node);
  const codes = takeCodes(command);
  const change = book.revision;

  if (change) {
    if (['变更中', '已放弃'].includes(change.state)) {
      if (change.bWhole) {
        throw new Error('整个需求已暂停，请先处理需求变更。');
      }
    }
  }

  for (const code of codes) {
    if (book.jobs.some(byCode.bind(null, code))) {
      throw new Error(code + ' 已有负责会话，不能再次分配。');
    }

    const { task, plan, basis } = latestTask(book, code);

    if (command.action === 'confirm') {
      if (node.parent !== plan || node.basis !== basis) {
        throw new Error('计划版本已变化。');
      }
    }

    book.jobs.push(createJob(root, node, task, plan, basis, host, command.bExclusive === true));
  }

  checkJobGraph(book);
}

export function newTurn(node: Session, caller: string, source: string, profile: Profile, code: string): Turn {

  if (currentTurn(node.turns)) {
    throw new Error('当前会话已有正在处理的请求。');
  }

  for (const previous of node.turns) {
    if (!previous.code) {
      if (previous.status === '待核对') {
        throw new Error('请先核对上次工具调用的结果。');
      }
    }
  }

  const turn = {
    caller, source, profile: { ...profile }, code, id: randomUUID(), status: '准备中',
    native: '', round: '', started: Date.now(), sent: 0, ended: 0, stopped: 0, summary: '', bDispatched: false,
  };
  node.turns.push(turn);
  return turn;
}

export function reserve(node: Session, job: Job) {

  const turn = newTurn(node, job.author, '', profileOf(node), job.task.code);
  const attempt: Attempt = {
    id: turn.id, owner: node.id, time: Date.now(), version: job.task.version, before: job.baseline,
    after: [], files: [], check: '尚未检查', approval: '', approvalTime: 0, bWriteApproved: false,
    evidence: '', reviews: [], prior: [],
  };
  job.attempts.push(attempt);
  job.bReviewExisting = false;
  job.status = '执行中';
  job.reason = '';
  job.protectedFiles = [...job.baseline];
  return turn;
}

export function requestStop(node: Session, job?: Job) {

  const turn = currentTurn(node.turns);

  if (turn) {
    if (job) {
      if (turn.code !== job.task.code) {
        throw new Error('任务轮次已变化。');
      }

      job.status = '正在暂停';
    }

    if (turn.status !== '正在暂停') {
      turn.status = '正在暂停';
      turn.stopped = Date.now();
    }
  }
}

export function pauseJob(book: Requirement, job: Job, reason: string) {

  if (!['已验收', '已跳过'].includes(job.status)) {
    hold(job.holds, reason);

    if (job.status === '执行中') {
      requestStop(requiredSession(book, job.owner), job);
    } else if (['待执行', '等待依赖', '等待文件', '等待授权'].includes(job.status)) {
      if (job.status === '等待授权') {
        const attempt = attemptFor(job);
        attempt.approval = '已撤销 · ' + reason;
        attempt.approvalTime = Date.now();

        if (!job.bUnreviewed) {
          job.protectedFiles = [];
        }
      }

      job.status = '已暂停';
    }
  }
}

export function pauseQueue(book: Requirement, node: Session, reason: string) {

  hold(node.holds, reason);

  for (const job of book.jobs.filter(ownedBy.bind(null, node.id))) {
    pauseJob(book, job, reason);
  }

  requestStop(node);
}

export function finishTransfer(book: Requirement, job: Job) {

  if (job.transfer) {
    if (!['正在暂停', '写入中', '待核对', '执行中'].includes(job.status)) {
      const target = requiredSession(book, job.transfer);
      const bExisting = book.jobs.some(ownedBy.bind(null, target.id));
      job.owner = target.id;
      job.transfer = '';
      unhold(job.holds, '交接中');

      if (bExisting) {
        // 独立移交到已有队列时，只暂停新接手的一项。
        if (!target.holds.includes('交接后待继续')) {
          hold(job.holds, '手动暂停单项');
        }
      } else {
        hold(target.holds, '交接后待继续');
      }
    }
  }
}

export function transfer(book: Requirement, source: Session, target: Session, command: Change) {

  if (source.stage === '执行') {
    for (const code of command.codes ?? []) {
      const job = ownJob(book, source, code);

      if (job.transfer) {
        throw new Error('已有交接正在进行。');
      }

      if (['已验收', '已跳过', '待验收', '写入中', '待复核'].includes(job.status)) {
        throw new Error('请先核对并处置本轮成果，不能直接移交。');
      }

      pauseJob(book, job, '交接中');
      job.transfer = target.id;
      finishTransfer(book, job);
    }
  }
}

export function reassign(book: Requirement, source: Session, job: Job, command: Change) {

  const target = writable(book, command.recipient || '');

  if (target.stage !== '执行') {
    throw new Error('只能移交给执行会话。');
  }

  if (target.id === source.id) {
    throw new Error('请选择另一个执行会话。');
  }

  if (profileOf(target).tool !== profileOf(source).tool) {
    throw new Error('切换工具需要新建子会话。');
  }

  transfer(book, source, target, { ...command, codes: [job.task.code] });
}

export function reopenDependents(book: Requirement, affected: string[]) {

  const scope = new Set(affected);

  for (const parent of scope) {
    for (const job of book.jobs) {
      if (job.task.needs.includes(parent)) {
        scope.add(job.task.code);
      }
    }
  }

  return [...scope];
}
