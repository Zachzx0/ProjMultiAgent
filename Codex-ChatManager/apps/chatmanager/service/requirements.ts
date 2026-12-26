import { randomUUID } from 'node:crypto';
import {
  lineage, stateOf, type Change, type Requirement, type Session,
} from '../../../packages/chatmanager/records';
import {
  conclusionOf, nearestDiscussion, requiredSession, sharePreview, snapshot, writable,
} from './context';
import { editDecision, recordVerdicts } from './decisions';
import { appendTask, confirmPlan, editTask, recordConclusion, syncConclusion } from './plans';

export interface Origin {
  source: string;

  text: string;
}

const labels = new Map([
  ['new', '创建需求'], ['rename', '更新资料'], ['session', '新建会话'], ['trash', '移入回收站'],
  ['archive', '归档'], ['restore', '恢复'], ['enable', '启用会话'], ['disable', '禁用会话'],
  ['send', '记录消息'], ['decision', '维护决定'], ['publish', '推送结论'], ['task', '更新任务草稿'],
  ['confirm', '确认计划版本'], ['synchronize', '同步结论'], ['import', '引用 Codex 选文'],
  ['ask', '发送工具消息'], ['stop', '请求中断'], ['configure', '更换模型设置'], ['fork', '切换工具并新建分支'],
  ['control', '处理任务'], ['launch', '授权执行'], ['revision', '处理需求变更'], ['acknowledge', '核对工具调用'],
]);

function required(value = '') {

  const text = value.trim();

  if (!text) {
    throw new Error('内容不能为空。');
  }

  return text;
}

export function newSession(id: string, parent: string, stage: string, name: string, time: number): Session {

  return {
    id, name, parent, stage, created: time, modified: time, state: 'live', bEnabled: true,
    messages: [], plan: { tasks: [], conclusions: [] }, confirmed: [], pending: [], basis: 0, holds: [], turns: [],
  };
}

export function newBook(id: string, name: string, description: string, time: number): Requirement {

  return {
    id, name: required(name), description, created: time, modified: time, state: 'live', version: 0,
    sessions: [], decisions: [], log: [], jobs: [],
  };
}

function hasSelection(parent: Session, target: string, text: string) {

  let bFound = false;

  for (const item of parent.messages) {
    if (item.id === target) {
      bFound = item.text.includes(text);
      break;
    }
  }

  for (const item of parent.plan.tasks) {
    if (item.code === target) {
      bFound = item.text.includes(text);
      break;
    }
  }

  return bFound;
}

function derive(book: Requirement, command: Change, time: number, origin?: Origin) {

  let stage: string = command.stage ?? '讨论';
  let parent = command.session;
  let name = command.name ?? stage + '会话 ' + (book.sessions.length + 1);
  let reference = origin;
  let basis = 0;

  if (command.action === 'import') {
    if (!origin) {
      throw new Error('请先选择并核对原生会话文字。');
    }

    stage = '讨论';
    parent = '';
    name = command.name ?? '引用讨论';
  } else if (parent) {
    const source = writable(book, parent);

    if (command.action === 'confirm') {
      stage = '执行';
      basis = confirmPlan(book, source, time, command.codes);
      name = '执行 · ' + source.name + ' v' + basis;
    } else if (command.action === 'fork') {
      stage = source.stage;
      name = command.name ?? source.name.slice(0, 55) + ' · 新分支';

      if (command.quote) {
        reference = { source: source.id, text: command.quote };
      }
    } else if (command.quote) {
      const text = required(command.quote);

      if (!hasSelection(source, command.target, text)) {
        throw new Error('选文与来源不一致，请重新选择。');
      }

      reference = { source: source.id + '/' + command.target, text };
    }

    source.modified = time;
  } else if (command.action === 'confirm') {
    throw new Error('请选择需要确认的计划。');
  }

  const session = newSession(command.id, parent, stage, name, time);
  session.basis = basis;

  if (reference) {
    session.messages.push({
      id: randomUUID(), text: reference.text, kind: '引用', source: reference.source, author: '来源选文', time,
    });

    if (stage === '计划') {
      appendTask(book, session, reference.text);
    }
  }

  book.sessions.push(session);
  return session.id;
}

function send(book: Requirement, session: Session, command: Change, author: string, time: number) {

  let text = required(command.text);
  const conclusion = /^结论[：:]\s*([\s\S]+)$/.exec(text);
  let kind = '消息';

  if (conclusion) {
    text = required(conclusion[1]);
    kind = '结论';
  }

  const message = { id: command.id, author, time, kind, text, source: '' };
  session.messages.push(message);

  if (conclusion) {
    recordConclusion(book, session, message);
  } else if (!text.startsWith('>')) {
    recordVerdicts(book, session, message);

    if (command.action === 'send') {
      if (session.stage === '计划') {
        appendTask(book, session, text);
      }
    }
  }
}

function publish(book: Requirement, session: Session, change: Change, time: number) {

  const preview = sharePreview(book, session.id, change.target);

  if (change.token !== preview.token) {
    throw new Error('目标、内容或可见范围已改变，请重新预览。');
  }

  const target = nearestDiscussion(book, session);
  const message = conclusionOf(session, change.target);
  const source = session.id + '/' + message.id;

  for (const item of target.messages) {
    if (item.source === source) {
      throw new Error('这条结论已经推送。');
    }
  }

  target.messages.push(snapshot(message, source, change.id, time));
  target.modified = time;
}

function restore(book: Requirement, id: string) {

  book.state = 'live';

  for (const item of lineage(book, id)) {
    item.state = 'live';
  }
}

function checkEditable(book: Requirement, command: Change) {

  if (command.action !== 'restore') {
    if (stateOf(book, command.session) !== 'live') {
      throw new Error('请先恢复需求或会话。');
    }

    if (command.session) {
      if (!['enable', 'trash', 'archive'].includes(command.action)) {
        writable(book, command.session);
      }
    }
  }
}

function manageSession(book: Requirement, change: Change, author: string, time: number) {

  const session = requiredSession(book, change.session);

  if (change.action === 'enable' || change.action === 'disable') {
    session.bEnabled = change.action === 'enable';
  } else if (change.action === 'send' || change.action === 'ask') {
    send(book, session, change, author, time);
  } else if (change.action === 'publish') {
    publish(book, session, change, time);
  } else if (change.action === 'task') {
    editTask(book, session, change);
  } else if (change.action === 'synchronize') {
    syncConclusion(book, session, change.target);
  } else {
    throw new Error('不支持的会话操作。');
  }
}

function updateDetails(book: Requirement, change: Change) {

  let item: { name: string; state: string } = book;

  if (change.session) {
    item = requiredSession(book, change.session);
  }

  if (change.action === 'rename') {
    item.name = required(change.name);

    if (!change.session) {
      book.description = change.description ?? book.description;
    }
  } else if (change.action === 'archive') {
    item.state = 'archive';
  } else {
    item.state = 'trash';
  }
}

export function revise(book: Requirement, change: Change, author: string, stamp: number, origin?: Origin) {

  checkEditable(book, change);
  const { action, session } = change;
  const time = Math.max(stamp, book.modified + 1);
  let focus = session;

  if (action === 'new') {
    const first = newSession(randomUUID(), '', '讨论', '需求讨论', time);
    book.sessions.push(first);
    focus = first.id;
  } else if (['session', 'import', 'confirm', 'fork'].includes(action)) {
    focus = derive(book, change, time, origin);
  } else if (action === 'decision') {
    editDecision(book, change, time);
  } else if (action === 'restore') {
    restore(book, session);
  } else if (['archive', 'trash', 'rename'].includes(action)) {
    updateDetails(book, change);

    if (action !== 'rename') {
      focus = '';
    }
  } else if (!['configure', 'stop', 'launch', 'control', 'revision', 'acknowledge'].includes(action)) {
    manageSession(book, change, author, time);
  }

  let name = book.name;

  if (session) {
    const current = requiredSession(book, session);
    current.modified = time;
    name = current.name;
  }

  book.version += 1;
  book.modified = time;
  const description = [labels.get(action), change.operation, change.target, name, author].filter(Boolean);
  book.log.push({ time, text: description.join(' · ') });
  return focus;
}
