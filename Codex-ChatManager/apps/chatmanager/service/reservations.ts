import { unwatchFile, watchFile } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { stateOf, type Requirement, type Session } from '../../../packages/chatmanager/records';
import { blocksQueue, byCode, currentTurn, ownedBy, type Job, type FileVersion } from '../../../packages/chatmanager/work';
import type { Stored } from './library';
import { overlaps, pathKey, requireFresh } from './files';
import { reopenDependents } from './tasks';
import { errorText } from '../../../packages/chatmanager/protocol';

interface Claim {
  project: string;

  book: string;

  code: string;

  files: FileVersion[];

  root: string;

  bExclusive: boolean;
}

function projectKey(file: FileVersion) {

  let root = file.key;

  for (const part of file.path.split('/')) {
    if (part) {
      root = dirname(root);
    }
  }

  return pathKey(root);
}

function conflict(left: FileVersion, right: FileVersion) {

  let bOverlap = overlaps(left.key, right.key);

  if (!bOverlap) {
    if (left.identity) {
      bOverlap = left.identity === right.identity;
    }
  }

  return bOverlap;
}

function heldBy(reservation: Claim, root: string, job: Job) {

  let bBusy = false;

  if (reservation.bExclusive || exclusiveScope(job)) {
    bBusy = overlaps(reservation.root, pathKey(root));
  }

  if (!bBusy) {
    for (const file of job.baseline) {
      if (reservation.files.some(conflict.bind(null, file))) {
        bBusy = true;
        break;
      }
    }
  }

  return bBusy;
}

function sameJob(reservation: Claim, project: string, book: string, code: string) {

  return (    reservation.project === project
          &&  reservation.book === book
          &&  reservation.code === code);
}

function claimFor(project: string, book: string, job: Job): Claim {

  const root = projectKey(job.protectedFiles[0]);
  return { project, book, code: job.task.code, files: job.protectedFiles, root, bExclusive: exclusiveScope(job) };
}

function directoryScope(file: FileVersion) {

  return file.digest === 'directory';
}

function exclusiveScope(job: Job) {

  let bExclusive = job.bExclusive;

  if (!bExclusive) {
    bExclusive = !job.baseline.length || job.baseline.some(directoryScope);
  }

  return bExclusive;
}

export function needsVersionCheck(job: Job) {

  return ['待执行', '等待文件', '等待依赖', '执行中', '等待授权', '待验收'].includes(job.status);
}

function monitoredPaths(records: Stored[]) {

  const paths = new Set<string>();

  for (const { book } of records) {
    for (const job of book.jobs) {
      if (!needsVersionCheck(job)) {
        continue;
      }

      for (const file of job.baseline) {
        paths.add(file.key);

        if (file.parent) {
          paths.add(file.parent.path);
        }
      }
    }
  }

  return paths;
}

export function checkReworkScope(book: Requirement, root: string, job: Job, affected: string[]) {

  for (const other of book.jobs) {
    if (other === job) {
      continue;
    }

    if (!other.bUnreviewed) {
      continue;
    }

    if (affected.includes(other.task.code)) {
      if (heldBy(claimFor('', book.id, other), root, job)) {
        throw new Error('请先处置下游 ' + other.task.code + ' 对同一范围的未验收改动，再重做上游。');
      }
    }
  }
}

export function waitingOn(book: Requirement, job: Job) {

  let name = '';

  for (const code of job.task.needs) {
    const task = book.jobs.find(byCode.bind(null, code));

    if (!task || task.status !== '已验收') {
      name = code;
      break;
    }

    if (task.holds.includes('需求变更')) {
      name = code;
      break;
    }
  }

  return name;
}

function waiting(job: Job, status: string, reason: string) {

  const bChanged = job.status !== status || job.reason !== reason;

  job.status = status;
  job.reason = reason;
  return bChanged;
}

export function jobReady(book: Requirement, row: Job) {

  let bReady = false;

  if (row.holds.length === 0) {
    if (['待执行', '等待文件', '等待依赖'].includes(row.status)) {
      if (stateOf(book, row.origin) === 'live') {
        bReady = canRunBeforeReview(book, row);
      }
    }
  }

  return bReady;
}

function canRunBeforeReview(book: Requirement, row: Job) {

  const blockers = book.jobs.filter(ownedBy.bind(null, row.owner)).filter(blocksQueue);
  let bAllowed = true;

  if (blockers.length) {
    // 下游成果要等上游重做后才能复核。只允许它的前置任务通过，不能放行无关项。
    const affected = reopenDependents(book, [row.task.code]);

    for (const blocker of blockers) {
      if (blocker.status !== '待复核') {
        bAllowed = false;
        break;
      }

      if (!affected.includes(blocker.task.code)) {
        bAllowed = false;
        break;
      }
    }
  }

  return bAllowed;
}

export function allowDispatch(book: Requirement, node: Session) {

  let bReady = false;

  if (stateOf(book, node.id) === 'live') {
    if (node.bEnabled) {
      if (!node.holds.length) {
        if (!currentTurn(node.turns)) {
          bReady = true;

          for (const turn of node.turns) {
            if (turn.status === '待核对') {
              bReady = false;
              break;
            }
          }
        }
      }
    }
  }

  return bReady;
}

export class Reservations {
  private readonly claims: Claim[] = [];

  private readonly buffers = new Map<string, string[]>();

  private monitored = new Set<string>();

  // 外部编辑可能发生在模型运行或等待用户确认时。写入前仍会同步核对完整版本。
  public monitor(records: Stored[], notify: () => void) {

    const paths = monitoredPaths(records);

    for (const path of this.monitored) {
      if (!paths.has(path)) {
        unwatchFile(path, notify);
      }
    }

    for (const path of paths) {
      if (!this.monitored.has(path)) {
        watchFile(path, { persistent: false, interval: 500 }, notify);
      }
    }

    this.monitored = paths;
  }

  public updateBuffers(client: string, paths: string[]) {

    this.buffers.set(client, paths.filter(isAbsolute).map(pathKey));
  }

  public leave(client: string) {

    this.buffers.delete(client);
  }

  public refresh(records: Stored[]) {

    this.claims.length = 0;

    for (const { project, book } of records) {
      for (const job of book.jobs) {
        if (job.protectedFiles.length) {
          this.add(project, book.id, job);
        }
      }
    }
  }

  public add(project: string, book: string, job: Job) {

    this.claims.push(claimFor(project, book, job));
  }

  public checkBuffers(scope: FileVersion[]) {

    for (const file of scope) {
      for (const paths of this.buffers.values()) {
        for (const path of paths) {
          if (overlaps(path, file.key)) {
            throw new Error('VS Code 中有未保存的改动，请先保存或处理冲突。');
          }
        }
      }
    }
  }

  public checkPublication(root: string, files: FileVersion[]) {

    this.checkBuffers(files);

    for (const claim of this.claims) {
      if (claim.bExclusive) {
        if (overlaps(claim.root, pathKey(root))) {
          throw new Error(claim.code + ' 正在保护项目，请先验收或处理任务。');
        }
      }

      for (const file of files) {
        if (claim.files.some(conflict.bind(null, file))) {
          throw new Error(file.path + ' 仍由 ' + claim.code + ' 保护，验收后才能提交。');
        }
      }
    }
  }

  public checkBuild(project: string, root: string, book: string, code: string) {

    for (const claim of this.claims) {
      if (!sameJob(claim, project, book, code)) {
        if (overlaps(claim.root, pathKey(root))) {
          throw new Error(claim.code + ' 正在保护项目文件，请先处理该任务再运行工程命令。');
        }
      }
    }
  }

  public assess(project: string, root: string, book: Requirement, job: Job) {

    const prerequisite = waitingOn(book, job);
    let bChanged = false;
    let bReady = false;

    if (prerequisite) {
      bChanged = waiting(job, '等待依赖', prerequisite + ' 尚未验收');
    } else {
      const busy = this.owner(project, root, book.id, job);

      if (busy) {
        let reason = busy;

        if (job.bUnreviewed) {
          reason += '若双方都在等待，可调整计划，撤回未取得的新增范围。';
        }

        bChanged = waiting(job, '等待文件', reason);
      } else {
        try {
          this.checkBuffers(job.baseline);
          requireFresh(root, job.scope, job.baseline);
          bReady = true;
        } catch (error) {
          bChanged = waiting(job, '待复核', errorText(error));
        }
      }
    }

    return { bReady, bChanged };
  }

  public owner(project: string, root: string, book: string, job: Job) {

    let reason = '';

    for (const entry of this.claims) {
      if (!sameJob(entry, project, book, job.task.code)) {
        if (heldBy(entry, root, job)) {
          reason = '文件由 ' + entry.code + ' 保护，等待验收或释放。';
          break;
        }
      }
    }

    return reason;
  }
}
