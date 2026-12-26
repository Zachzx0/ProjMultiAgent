import type { Change, Requirement, Session } from '../../../packages/chatmanager/records';
import { currentTurn, ownedBy } from '../../../packages/chatmanager/work';
import type { ModelCatalog } from './catalog';
import type { Interaction } from './library';
import type { Review } from './review';
import type { WorkspaceStore } from './store';
import { requiredSession } from './context';
import {
  authorize, newTurn, pauseQueue, profileOf, requestStop, transfer,
} from './tasks';
import { guardDeletion, resolveChange, trackChange } from './revisions';
import { activity } from './lifecycle';
import type { ProjectRuns } from './project-runs';

function configure(node: Session, command: Change, catalog: ModelCatalog) {

  const { profile } = command;

  if (!profile) {
    throw new Error('请选择一个可用模型。');
  }

  if (node.profile) {
    if (node.profile.tool !== profile.tool) {
      throw new Error('切换工具需要新建子会话。');
    }
  }

  if (currentTurn(node.turns)) {
    throw new Error('请先等待当前轮次结束。');
  }

  catalog.check(profile);
  node.profile = profile;
}

function stop(book: Requirement, node: Session, target: string) {

  const turn = currentTurn(node.turns);

  if (!turn) {
    throw new Error('本轮已经结束。');
  }

  if (target) {
    if (turn.id !== target) {
      throw new Error('原轮次已结束，请刷新。');
    }
  }

  if (turn.code) {
    pauseQueue(book, node, '手动暂停队列');
  } else {
    requestStop(node);
  }
}

function acknowledge(node: Session, target: string) {

  const turn = node.turns.at(-1);

  if (!turn || turn.id !== target) {
    throw new Error('原轮次已变化。');
  }

  if (turn.code) {
    throw new Error('请在任务详情中核对。');
  }

  if (turn.status !== '待核对') {
    throw new Error('原调用已经处理。');
  }

  turn.status = '已核对';
}

function ask(root: string, book: Requirement, node: Session, command: Change, host: string) {

  const text = (command.text ?? '').trim();
  const explicit = /^(?:请)?(?:开始)?执行\s*(T\d+(?:[，、,\s]+T\d+)*)[。！!]?$/iu.exec(text);
  let bLaunch = false;

  if (node.stage === '执行') {
    if (explicit) {
      const codes = explicit[1].toUpperCase().split(/[，、,\s]+/u);
      authorize(root, book, node, { ...command, codes }, host);
      bLaunch = true;
    }
  }

  if (!bLaunch) {
    newTurn(node, host, command.id, profileOf(node), '');
  }
}

function prepareFork(book: Requirement, target: Session, command: Change) {

  const source = requiredSession(book, command.session);
  const previous = profileOf(source);

  if (previous.tool === profileOf(target).tool) {
    throw new Error('请选择另一个工具。');
  }

  transfer(book, source, target, command);
}

export class Actions implements Interaction {
  private readonly database: WorkspaceStore;

  private readonly catalog: ModelCatalog;

  private readonly review: Review;

  private readonly runs: ProjectRuns;

  public constructor(database: WorkspaceStore, catalog: ModelCatalog, review: Review, runs: ProjectRuns) {

    this.database = database;
    this.catalog = catalog;
    this.review = review;
    this.runs = runs;
  }

  public apply(project: string, book: Requirement, command: Change, host: string, focus: string) {

    const { action } = command;
    const root = this.database.resolveProject(project).path;
    this.runs.checkChange(project, book, command);

    if (['new', 'session', 'confirm', 'fork', 'import'].includes(action)) {
      this.create(root, book, command, host, focus);
    } else if (action === 'archive' || action === 'trash') {
      guardDeletion(book, command.session);
    } else if (action === 'control') {
      this.review.control(project, root, book, command, host);
    } else if (action === 'revision') {
      resolveChange(root, book, command, host);
    } else if (command.session) {
      const node = requiredSession(book, command.session);

      if (action === 'configure') {
        configure(node, command, this.catalog);
      } else if (action === 'ask') {
        ask(root, book, node, command, host);
      } else if (action === 'disable') {
        if (currentTurn(node.turns) || book.jobs.some(ownedBy.bind(null, node.id))) {
          pauseQueue(book, node, '已禁用');
        }
      } else if (action === 'stop') {
        stop(book, node, command.target);
      } else if (action === 'acknowledge') {
        acknowledge(node, command.target);
      } else if (action === 'launch') {
        if (command.profile) {
          configure(node, command, this.catalog);
        }

        authorize(root, book, node, command, host);
      }
    } else if (['ask', 'stop', 'launch', 'configure', 'acknowledge'].includes(action)) {
      throw new Error('请先选择会话。');
    }

    trackChange(book, command);
    activity(book);
  }

  private create(root: string, book: Requirement, command: Change, host: string, focus: string) {

    const node = requiredSession(book, focus);
    const defaults = this.database.library.preferences().profiles;
    node.profile = command.profile ?? defaults[node.stage];

    if (command.profile) {
      this.catalog.check(command.profile);
    }

    if (command.action === 'fork') {
      prepareFork(book, node, command);
    } else if (command.action === 'confirm') {
      if (command.codes) {
        authorize(root, book, node, command, host);
      }
    }
  }
}
