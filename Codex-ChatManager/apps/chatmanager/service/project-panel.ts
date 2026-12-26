import { randomUUID } from 'node:crypto';
import type { ProjectIntent, ProjectRequest, ProjectResult } from '../../../packages/chatmanager/project';
import { errorText, type Project } from '../../../packages/chatmanager/protocol';
import type { Focus, Requirement } from '../../../packages/chatmanager/records';
import { writable } from './context';
import { inspectProject } from './inspection';
import type { ProjectRuns, RunScope } from './project-runs';

interface Pending {
  id: string;

  cursor: string;

  controller: AbortController;

  result?: ProjectResult;

  error: string;
}

interface Approval {
  token: string;

  fingerprint: string;

  intent: ProjectIntent;

  label: string;

  version: number;

  cursor: string;

  expires: number;
}

// 一个已认证的连接只保留最新的一次查询和预览。切换焦点或离开项目时全部作废。
export class ProjectPanel {
  private readonly runs: ProjectRuns;

  private readonly project: Project;

  private pending?: Pending;

  private approval?: Approval;

  public constructor(project: Project, runs: ProjectRuns) {

    this.project = project;
    this.runs = runs;
  }

  public clear() {

    if (this.pending) {
      this.pending.controller.abort();
      this.pending = undefined;
    }

    this.approval = undefined;
  }

  public request(book: Requirement, focus: Focus, request: ProjectRequest, host: string): ProjectResult {

    const session = writable(book, focus.session);
    const scope = { root: this.project.path, project: this.project.id, book: book.id, session: session.id };
    let result: ProjectResult;

    if (request.phase === 'inspect' || request.phase === 'prepare') {
      this.clear();
      const pending = { id: randomUUID(), cursor: focus.cursor, controller: new AbortController(), error: '' };
      this.pending = pending;
      void this.load(pending, scope, request, book.version);
      result = { pending: pending.id, text: '' };
    } else if (request.phase === 'poll') {
      result = this.poll(focus.cursor, request.token);
    } else if (request.phase === 'dismiss') {
      this.dismiss(request.token);
      result = { text: '' };
    } else if (request.phase === 'cancel') {
      this.runs.cancel(scope, request.token ?? '');
      result = { text: '已请求中断，请核对最终状态。' };
    } else {
      result = this.confirm(scope, book, request, host);
    }

    return result;
  }

  private dismiss(token = '') {

    if (this.pending) {
      if (this.pending.id === token) {
        this.clear();
      }
    }

    if (this.approval) {
      if (this.approval.token === token) {
        this.clear();
      }
    }
  }

  private async load(item: Pending, scope: RunScope, request: ProjectRequest, version: number) {

    const signal = item.controller.signal;

    try {
      if (request.phase === 'inspect') {
        if (!request.query) {
          throw new Error('请选择查询类型。');
        }

        item.result = await inspectProject(scope.root, request.query, signal);
      } else {
        const intent = request.intent;

        if (!intent) {
          throw new Error('请选择要预览的操作。');
        }

        const { fingerprint, label, text } = await this.runs.preview(scope, intent, signal);
        signal.throwIfAborted();
        const token = randomUUID();
        this.approval = {
          token, fingerprint, intent, label, version, cursor: item.cursor, expires: Date.now() + 180000,
        };
        item.result = { text, token, action: intent.action };
      }
    } catch (error) {
      item.error = errorText(error);
    }
  }

  private poll(cursor: string, token = '') {

    const item = this.pending;

    if (!item) {
      throw new Error('查询已过期，请重新打开。');
    }

    if (item.id !== token || item.cursor !== cursor) {
      throw new Error('查询已过期，请重新打开。');
    }

    if (item.error) {
      throw new Error(item.error);
    }

    return item.result ?? { pending: item.id, text: '' };
  }

  private confirm(scope: RunScope, book: Requirement, request: ProjectRequest, host: string) {

    const approval = this.approval;

    if (!approval) {
      throw new Error('确认已失效或已使用，请重新预览。');
    }

    if (approval.token !== request.token) {
      throw new Error('确认已失效或已使用，请重新预览。');
    }

    this.clear();

    if (approval.cursor !== request.cursor || approval.version !== book.version) {
      throw new Error('需求或会话已变化，请重新预览。');
    }

    if (approval.intent.action !== request.action) {
      throw new Error('确认与预览的操作不同。');
    }

    if (Date.now() >= approval.expires) {
      throw new Error('确认已超时，请重新预览。');
    }

    const { intent, fingerprint, label } = approval;
    const id = this.runs.start(scope, intent, fingerprint, label, host);
    return { text: '已开始核对并执行，结果将保存在当前会话。', token: id };
  }
}
