import { randomUUID } from 'node:crypto';
import type { Change, Requirement, Session } from '../../../packages/chatmanager/records';
import { currentTurn, ownedBy, type Diff, type Evidence, type Job } from '../../../packages/chatmanager/work';
import { digest, requiredSession } from './context';
import { fileContents, fileList, requireFresh, versions } from './files';
import { type LibraryStore } from './library';
import { checkReworkScope, type Reservations, waitingOn } from './reservations';
import {
  attemptFor, finishTransfer, hold, ownJob, pauseJob, pauseQueue, reassign, reopenDependents, unhold,
} from './tasks';

const manualReasons = ['手动暂停队列', '已禁用', '项目已断开', '后台重启', '交接后待继续', '运行中断'];

function clearManual(items: string[]) {

  for (const name of manualReasons) {
    unhold(items, name);
  }
}

function requireStatus(job: Job, ...expected: string[]) {

  if (!expected.includes(job.status)) {
    throw new Error('任务状态已变化，请刷新后核对。');
  }
}

function reviewStamp(job: Job, mark: string, host: string, text = '') {

  const attempt = attemptFor(job);
  const stamp = new Date().toISOString();
  attempt.reviews.push([stamp, host, mark, text].filter(Boolean).join(' · '));
}

function checkActive(node: Session, job: Job) {

  if (node.holds.length || job.holds.length) {
    throw new Error('存在待处理的暂停原因，请先核对并继续。');
  }
}

function continueItem(job: Job) {

  if (job.status === '已暂停') {
    if (!job.holds.length) {
      job.status = '待执行';
      job.reason = '';
    }
  }
}

function resumeQueue(book: Requirement, node: Session) {

  if (currentTurn(node.turns)) {
    throw new Error('请等待原轮次停止。');
  }

  clearManual(node.holds);

  for (const job of book.jobs.filter(ownedBy.bind(null, node.id))) {
    clearManual(job.holds);
    continueItem(job);
  }
}

function requestWrite(job: Job, host: string, bAllow: boolean) {

  requireStatus(job, '等待授权');
  const attempt = attemptFor(job);

  if (attempt.approval) {
    throw new Error('该授权已处理。');
  }

  attempt.approvalTime = Date.now();

  if (bAllow) {
    attempt.approval = host + ' · 允许本次写入';
    attempt.bWriteApproved = true;
    job.status = '写入中';
  } else {
    attempt.approval = host + ' · 拒绝本次写入';
    job.status = '需返工';
    job.reason = '写入被拒绝。未自动重做。';

    if (!job.bUnreviewed) {
      job.protectedFiles = [];
    }
  }
}

function reviewResult(book: Requirement, job: Job, host: string, bAccept: boolean, text: string) {

  requireStatus(job, '待验收');

  if (bAccept) {
    if (waitingOn(book, job)) {
      throw new Error('依赖任务需要重新验收。');
    }

    reviewStamp(job, '验收通过', host, text);
    job.status = '已验收';
    job.reason = '';
    job.protectedFiles = [];
    job.bUnreviewed = false;
  } else {
    reviewStamp(job, '驳回', host, text);
    job.status = '需返工';
    job.reason = text || '本轮未通过人工验收。';
    job.instruction = text;
  }
}

function invalidateResult(book: Requirement, related: Job) {

  if (related.status === '已验收') {
    related.bReviewExisting = true;
  }

  if (['已验收', '待验收', '失败', '需返工', '待确认范围'].includes(related.status)) {
    related.status = '待复核';
    related.requested = [];
    related.reason = '上游任务重做，待上游验收后请重新读取现场或重做本项。';
  } else if (['执行中', '等待授权', '写入中'].includes(related.status)) {
    pauseJob(book, related, '手动暂停单项');
  }
}

function redo(root: string, book: Requirement, job: Job, text: string, host: string) {

  requireStatus(job, '失败', '已验收', '需返工', '待复核');
  const affected = reopenDependents(book, [job.task.code]);
  checkReworkScope(book, root, job, affected);

  if (job.attempts.length) {
    reviewStamp(job, '手动重做', host, text);
  }

  for (const related of book.jobs) {
    if (related !== job) {
      if (affected.includes(related.task.code)) {
        invalidateResult(book, related);
      }
    }
  }

  job.status = '待执行';
  job.reason = '';
  job.instruction = text || job.instruction;
}

function addScope(root: string, job: Job, command: Change, host: string) {

  requireStatus(job, '待确认范围');
  const requested = fileList(command.files || job.requested.join('\n'));
  const scope = [...new Set([...job.scope, ...requested])];

  if (scope.length > 32) {
    throw new Error('范围超过 32 项，请拆分任务。');
  }

  requireFresh(root, job.scope, job.baseline);
  const baseline = versions(root, scope);
  reviewStamp(job, '确认扩大范围', host, requested.join('、'));
  job.scope = scope;
  job.baseline = baseline;
  job.status = '待执行';
  job.requested = [];
  job.reason = '';
}

function recheckFiles(root: string, job: Job, previous: Evidence) {

  const baseline = versions(root, job.scope);
  const contents = fileContents(root, baseline);
  const files: Diff[] = [];
  const original = new Map<string, Diff>();

  for (const diff of previous.files) {
    original.set(diff.path, diff);
  }

  for (const file of baseline) {
    if (file.digest !== 'directory') {
      const old = original.get(file.path);
      let before = '';
      let from = 'unknown';

      if (old) {
        before = old.before;
        from = old.from;
      }

      const to = file.bPresent ? 'write' : 'delete';
      files.push({ path: file.path, from, to, before, after: contents[file.path] });
    }
  }

  return { baseline, evidence: { id: randomUUID(), check: '已重新读取现场 · 工程测试待人工核验', files } };
}

function priorEvidence(store: LibraryStore, project: string, book: Requirement, job: Job) {

  let selected: Evidence = { id: '', files: [], check: '无原始证据' };

  for (const attempt of [...job.attempts].reverse()) {
    if (attempt.evidence) {
      if (attempt.bWriteApproved) {
        selected = store.evidence(project, book.id, attempt.evidence);
        break;
      }
    }
  }

  return selected;
}

function refreshEvidence(store: LibraryStore, project: string, root: string, book: Requirement, job: Job, host: string) {

  requireStatus(job, '待验收', '待核对', '待复核', '需返工', '等待授权', '失败', '已暂停');
  const current = versions(root, job.scope);

  if (job.bUnreviewed || job.bReviewExisting) {
    const attempt = attemptFor(job);
    const old = priorEvidence(store, project, book, job);
    const next = recheckFiles(root, job, old);
    store.addEvidence(project, book.id, next.evidence);

    if (attempt.evidence) {
      attempt.prior.push(attempt.evidence);
    }

    attempt.evidence = next.evidence.id;
    attempt.after = next.baseline;
    attempt.check = next.evidence.check;
    job.protectedFiles = next.baseline;
    job.bUnreviewed = true;
    job.bReviewExisting = false;
    job.status = '待验收';
  } else {
    if (job.status === '等待授权') {
      const attempt = attemptFor(job);
      attempt.approval = host + ' · 旧候选已撤销';
      attempt.approvalTime = Date.now();
    }

    job.status = '已暂停';
    hold(job.holds, '手动暂停单项');
    job.protectedFiles = [];
  }

  job.baseline = current;
  job.reason = '已读取当前工程版本，请重新核对。';

  if (job.attempts.length) {
    reviewStamp(job, '重新核对文件', host);
  }

  finishTransfer(book, job);
}

function checkAttempt(job: Job, command: Change) {

  const attempt = job.attempts.at(-1);

  if (attempt) {
    if (command.attempt !== attempt.id) {
      throw new Error('请重新核对本次尝试，旧结果不能操作新版本。');
    }

    if (['apply', 'deny', 'accept', 'reject'].includes(command.operation ?? '')) {
      if (command.token !== attempt.evidence) {
        throw new Error('差异已经变化，请重新核对。');
      }
    }
  }
}

export class Review {
  private readonly store: LibraryStore;

  private readonly reservations: Reservations;

  public constructor(store: LibraryStore, reservations: Reservations) {

    this.store = store;
    this.reservations = reservations;
  }

  public control(project: string, root: string, book: Requirement, command: Change, host: string) {

    const node = requiredSession(book, command.session);
    const operation = command.operation;

    if (operation === 'pause') {
      pauseQueue(book, node, '手动暂停队列');
    } else if (operation === 'resume') {
      resumeQueue(book, node);
    } else {
      const job = ownJob(book, node, command.target);
      checkAttempt(job, command);

      if (operation === 'verify' || operation === 'refresh') {
        if (job.status === '待核对') {
          if (operation !== 'verify') {
            throw new Error('需先确认原工具已停止并核对现场。');
          }

          const last = attemptFor(job);
          const session = requiredSession(book, last.owner);

          for (const turn of session.turns) {
            if (turn.id === last.id) {
              if (turn.status === '待核对') {
                turn.status = '已核对';
              }
            }
          }
        } else if (operation === 'verify') {
          throw new Error('原轮次已经核对。');
        }

        this.reservations.checkBuffers(job.baseline);

        if (job.bUnreviewed || job.bReviewExisting) {
          if (job.status === '待复核') {
            if (waitingOn(book, job)) {
              throw new Error('请等待上游任务验收后再复核已有成果。');
            }
          }

          const conflict = this.reservations.owner(project, root, book.id, job);

          if (conflict) {
            throw new Error(conflict);
          }
        }

        refreshEvidence(this.store, project, root, book, job, host);
      } else {
        this.transition(book, root, job, command, host);
      }
    }
  }

  private transition(book: Requirement, root: string, job: Job, command: Change, host: string) {

    const { operation, text } = command;
    const node = requiredSession(book, job.owner);

    if (operation === 'transfer') {
      reassign(book, node, job, command);
    } else if (operation === 'hold') {
      pauseJob(book, job, '手动暂停单项');
    } else if (operation === 'continue') {
      unhold(job.holds, '手动暂停单项');
      continueItem(job);
    } else if (operation === 'deny') {
      requestWrite(job, host, false);
    } else if (operation === 'reject') {
      reviewResult(book, job, host, false, text ?? '');
    } else if (operation === 'decline') {
      requireStatus(job, '待确认范围');
      reviewStamp(job, '拒绝扩大范围', host);
      job.requested = [];
      job.status = '需返工';
      job.reason = '保留原范围，请补充意见后重做。';
    } else if (operation === 'skip') {
      requireStatus(job, '待执行', '已暂停', '等待文件', '等待依赖', '失败', '需返工', '待确认范围');

      if (job.bUnreviewed) {
        throw new Error('仍有待核对改动，不能跳过。');
      }

      job.status = '已跳过';
      job.protectedFiles = [];
    } else {
      checkActive(node, job);
      this.reservations.checkBuffers(job.baseline);

      // 验收后文件可能又有变化。重做仍先撤销旧验收，派发时再校验，过期则进入待复核。
      if (operation !== 'retry') {
        requireFresh(root, job.scope, job.baseline);
      }

      if (operation === 'apply') {
        requestWrite(job, host, true);
      } else if (operation === 'accept') {
        const attempt = attemptFor(job);

        if (digest(attempt.after) !== digest(job.baseline)) {
          throw new Error('验收版本不一致，请刷新差异。');
        }

        reviewResult(book, job, host, true, text ?? '');
      } else if (operation === 'retry') {
        redo(root, book, job, text ?? '', host);
      } else if (operation === 'expand') {
        addScope(root, job, command, host);
      } else {
        throw new Error('请选择任务操作。');
      }
    }
  }
}
