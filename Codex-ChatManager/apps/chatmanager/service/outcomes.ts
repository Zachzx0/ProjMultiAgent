import { randomUUID } from 'node:crypto';
import type { Requirement, Session } from '../../../packages/chatmanager/records';
import type { Job, Turn } from '../../../packages/chatmanager/work';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { Outcome } from './provider';
import { attemptFor, finishTransfer, hold, ownJob, pauseJob } from './tasks';
import { evidenceFor, proposalOf, requireFresh, scopeRequest } from './files';
import { deliverReply } from './materials';

function executionResult(root: string, job: Job, turn: Turn, outcome: Outcome) {

  let evidence;

  if (outcome.status !== '待核对') {
    try {
      requireFresh(root, job.scope, job.baseline);
    } catch (error) {
      job.status = '待复核';
      job.reason = errorText(error);
      turn.status = '已暂停';
      turn.summary = job.reason;
    }
  }

  if (job.status === '待复核') {
    if (!job.bUnreviewed) {
      job.protectedFiles = [];
    }
  } else if (outcome.status === '完成') {
    const response = proposalOf(outcome.text);
    job.requested = scopeRequest(root, job, response);
    turn.summary = response.summary;
    job.reason = response.summary;

    if (job.requested.length) {
      job.status = '待确认范围';

      if (!job.bUnreviewed) {
        job.protectedFiles = [];
      }
    } else {
      evidence = evidenceFor(root, job, randomUUID(), response);
      const attempt = attemptFor(job);
      attempt.evidence = evidence.id;
      attempt.files = evidence.files.map(diffPath);
      attempt.check = evidence.check;
      job.status = '等待授权';
    }
  } else {
    job.status = outcome.status;
    job.reason = outcome.text.slice(0, 1000);

    if (job.status !== '待核对') {
      if (!job.bUnreviewed) {
        job.protectedFiles = [];
      }
    }
  }

  return evidence;
}

function diffPath(file: { path: string }) {

  return file.path;
}

export function finishCall(book: Requirement, node: Session, turn: Turn, outcome: Outcome, root: string) {

  let evidence;
  turn.status = outcome.status;
  turn.ended = Date.now();
  turn.summary = outcome.text.slice(0, 1000);

  if (turn.code) {
    const job = ownJob(book, node, turn.code);

    try {
      evidence = executionResult(root, job, turn, outcome);

      // 停止与完成交错时留下工具实际终态和候选差异，撤销旧轮次的写入入口。
      if (job.status === '等待授权') {
        if (turn.stopped > 0) {
          pauseJob(book, job, job.holds[0] || '运行中断');
          job.reason = '暂停时工具已返回候选差异。原写入请求已撤销，继续后会重新生成。';
        }
      }
    } catch (error) {
      job.status = '失败';
      job.reason = errorText(error);
      turn.summary = job.reason;
      turn.status = '失败';

      if (!job.bUnreviewed) {
        job.protectedFiles = [];
      }
    }

    if (job.status === '已暂停') {
      if (!job.holds.length) {
        hold(node.holds, '运行中断');
      }
    }

    finishTransfer(book, job);
  } else if (turn.status === '完成') {
    try {
      deliverReply(book, node, turn, outcome.text);
    } catch (error) {
      turn.status = '失败';
      turn.summary = errorText(error);
    }
  }

  return evidence;
}
