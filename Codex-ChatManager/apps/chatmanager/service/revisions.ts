import { randomUUID } from 'node:crypto';
import { subtree, type Requirement, type Change } from '../../../packages/chatmanager/records';
import type { Job } from '../../../packages/chatmanager/work';
import { requiredSession, writable } from './context';
import { fileList, versions } from './files';
import { confirmPlan } from './plans';
import { checkJobGraph, hold, jobFor, pauseJob, reopenDependents, unhold } from './tasks';

export function guardDeletion(book: Requirement, node: string) {

  const members = new Set<string>();

  for (const item of subtree(book, node)) {
    members.add(item.id);
    const session = requiredSession(book, item.id);

    for (const turn of session.turns) {
      if (['准备中', '运行中', '正在暂停', '待核对'].includes(turn.status)) {
        throw new Error('分支仍有未结束的调用，请先停止并核对。');
      }
    }
  }

  for (const job of book.jobs) {
    if (    members.has(job.origin)
        ||  members.has(job.owner)
        ||  members.has(job.transfer)) {
      if (!['已验收', '已跳过'].includes(job.status)) {
        throw new Error('仍有执行任务或未验收结果。请先完成验收或处置任务。');
      }
    }
  }
}

function openChange(book: Requirement, target: string[], reason: string) {

  let scope = target;
  let bWhole = target.length === 0;

  if (!target.length) {
    scope = [];

    for (const item of book.jobs) {
      scope.push(item.task.code);
    }
  }

  const previous = book.revision;

  if (previous) {
    if (['变更中', '已放弃'].includes(previous.state)) {
      scope = [...new Set([...scope, ...previous.scope])];

      if (previous.bWhole) {
        bWhole = true;
      }
    }
  }

  const affected = reopenDependents(book, scope);

  for (const code of affected) {
    const job = jobFor(book, code);
    hold(job.holds, '需求变更');
    pauseJob(book, job, '需求变更');
  }

  book.revision = { id: randomUUID(), state: '变更中', scope: affected, reason, bWhole };
}

function replaceTask(root: string, book: Requirement, job: Job, host: string) {

  const plan = writable(book, job.origin);
  const version = confirmPlan(book, plan, Date.now(), [job.task.code]);
  const task = plan.confirmed[version - 1].tasks[0];

  if (!task.acceptance.trim()) {
    throw new Error('新版任务缺少验收条件。');
  }

  const scope = fileList(task.files);

  if (job.bUnreviewed) {
    // 已申请但尚未取得的新增范围可以从新版撤回，已写入的范围必须保留。
    for (const file of job.protectedFiles) {
      if (!scope.includes(file.path)) {
        throw new Error('新版计划未包含尚未验收的文件，请先处置原改动。');
      }
    }
  }

  job.task = structuredClone(task);
  job.origin = plan.id;
  job.basis = version;
  job.author = host;
  job.granted = Date.now();
  job.scope = scope;
  job.baseline = versions(root, scope);
  job.requested = [];

  if (job.status === '已验收') {
    job.bReviewExisting = true;
  }

  if (job.bUnreviewed || job.bReviewExisting) {
    job.status = '待复核';
    job.reason = '请核对已有成果是否符合新版本。';
  } else {
    job.status = '已暂停';
  }

  unhold(job.holds, '需求变更');
  hold(job.holds, '手动暂停单项');
}

function checkStopped(job: Job) {

  if (['执行中', '正在暂停', '待核对', '写入中'].includes(job.status)) {
    throw new Error(job.task.code + ' 仍需等待中断或核对。');
  }
}

export function resolveChange(root: string, book: Requirement, change: Change, host: string) {

  const current = book.revision;
  const { operation } = change;

  if (operation === 'begin') {
    if (!book.jobs.length) {
      throw new Error('当前没有已授权的任务。');
    }

    openChange(book, change.codes || [], change.text || '重新讨论或调整计划');
  } else {
    if (!current || current.id !== change.target) {
      throw new Error('变更范围已更新，请重新核对。');
    }

    if (operation === 'original') {
      if (current.state !== '已放弃') {
        throw new Error('请先选择放弃本次变更。');
      }

      for (const code of current.scope) {
        const job = jobFor(book, code);
        checkStopped(job);
        unhold(job.holds, '需求变更');

        if (job.status === '已暂停') {
          if (!job.holds.length) {
            job.status = '待执行';
          }
        }
      }

      current.state = '已恢复';
    } else if (current.state !== '变更中') {
      throw new Error('没有待处理的变更。');
    } else if (operation === 'abandon') {
      current.state = '已放弃';
    } else if (operation === 'replace') {
      for (const code of current.scope) {
        const job = jobFor(book, code);
        checkStopped(job);
        replaceTask(root, book, job, host);
      }

      checkJobGraph(book);
      current.state = '已更新';
    } else {
      throw new Error('请选择变更处置方式。');
    }
  }
}

export function trackChange(book: Requirement, change: Change) {

  if (book.jobs.length) {
    const related: string[] = [];

    if (change.action === 'task') {
      const edited = change.task;

      if (edited) {
        for (const job of book.jobs) {
          if (job.task.code === edited.code) {
            related.push(job.task.code);
          }
        }
      }
    } else if (['decision', 'ask', 'send'].includes(change.action)) {
      const ids = new Set<string>();

      if (change.action === 'decision') {
        ids.add(change.target);
      } else {
        for (const item of book.decisions) {
          if (item.source === change.id) {
            ids.add(item.id);
          }
        }
      }

      for (const job of book.jobs) {
        if (job.task.decisions.some(ids.has.bind(ids))) {
          related.push(job.task.code);
        }
      }
    }

    if (related.length) {
      openChange(book, related, '已授权的任务或关联决定有变更');
    } else if (change.action === 'rename') {
      if (!change.session) {
        if (change.description !== undefined) {
          openChange(book, [], '需求说明发生变化，请核对影响范围');
        }
      }
    }
  }
}
