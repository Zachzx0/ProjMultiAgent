import type { Requirement, Session } from '../../../packages/chatmanager/records';
import { blocksQueue, currentTurn, isWorking, ownedBy, type Job, type Turn } from '../../../packages/chatmanager/work';
import { attemptFor, hold, ownJob } from './tasks';

function unfinished(job: Job) {

  return !['已验收', '已跳过'].includes(job.status);
}

function restoreQueue(book: Requirement, node: Session) {

  let bChanged = false;
  const run = (node.runs ?? []).at(-1);

  if (run) {
    if (run.status === '运行中') {
      run.status = '待核对';
      run.output = '后台中断，结果未知。请检查工程或远端状态，未自动重试。';
      run.ended = Date.now();
      bChanged = true;
    }
  }

  const turn = currentTurn(node.turns);

  if (turn) {
    const bUnknown = turn.bDispatched;
    const status = bUnknown ? '待核对' : '已暂停';
    turn.status = status;
    turn.summary = bUnknown ? '后台中断，未核对原调用结果。' : '已确认尚未发出调用。';
    turn.ended = Date.now();

    if (turn.code) {
      const job = ownJob(book, node, turn.code);
      job.status = status;
      job.reason = turn.summary;
    }

    bChanged = true;
  }

  const items = book.jobs.filter(ownedBy.bind(null, node.id)).filter(unfinished);

  for (const job of items) {
    if (job.status === '写入中') {
      job.status = '待核对';
      job.bUnreviewed = true;
      job.reason = '写入期间后台退出。请检查原始差异和当前文件，未再次写入。';
      bChanged = true;
    } else if (job.status === '等待授权') {
      const attempt = attemptFor(job);
      attempt.approval = '后台重启，原授权请求已撤销';
      attempt.approvalTime = Date.now();
      job.status = '已暂停';
      bChanged = true;
    } else if (['待执行', '等待文件', '等待依赖'].includes(job.status)) {
      job.status = '已暂停';
      bChanged = true;
    }

    if (!node.holds.includes('后台重启')) {
      hold(node.holds, '后台重启');
      bChanged = true;
    }
  }

  return bChanged;
}

export function recoverBook(book: Requirement) {

  let bChanged = false;

  for (const node of book.sessions) {
    if (restoreQueue(book, node)) {
      bChanged = true;
    }
  }

  return bChanged;
}

function pendingChat(turn: Turn) {

  let bPending = false;

  if (!turn.code) {
    bPending = isWorking(turn) || turn.status === '待核对';
  }

  return bPending;
}

function pendingJob(job: Job) {

  let bPending = job.bUnreviewed;

  if (!bPending) {
    bPending = blocksQueue(job) || ['待执行', '等待文件', '等待依赖'].includes(job.status);
  }

  return bPending;
}

export function pendingCount(book: Requirement): number {

  const jobs = book.jobs.filter(pendingJob);
  let count = jobs.length;

  for (const node of book.sessions) {
    count += node.turns.filter(pendingChat).length;
    const run = (node.runs ?? []).at(-1);

    if (!run) {
      continue;
    }

    if (run.status !== '运行中') {
      continue;
    }

    let bCounted = false;

    for (const job of jobs) {
      if (job.task.code === run.task) {
        bCounted = true;
        break;
      }
    }

    if (!bCounted) {
      count += 1;
    }
  }

  return count;
}

export function activity(book: Requirement) {

  for (const node of book.sessions) {
    const turn = currentTurn(node.turns);
    const jobs = book.jobs.filter(ownedBy.bind(null, node.id));
    let label = '';
    const run = (node.runs ?? []).at(-1);

    if (run && run.status === '运行中') {
      label = '运行中';
    } else if (turn) {
      label = turn.status === '正在暂停' ? '正在暂停' : '执行中';
    } else if (jobs.length) {
      const relevant = jobs.filter(unfinished);
      label = '已结束';

      if (relevant.length) {
        label = relevant[0].status;

        for (const job of relevant) {
          if (['等待授权', '待核对', '待验收', '待复核', '失败', '需返工'].includes(job.status)) {
            label = job.status;
            break;
          }
        }
      }
    }

    node.activity = label;
  }
}
