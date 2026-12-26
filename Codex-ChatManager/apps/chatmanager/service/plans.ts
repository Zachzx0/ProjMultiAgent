import { randomUUID } from 'node:crypto';
import {
  matchesId, stateOf, type Change, type Message, type Requirement, type Session, type Task, type ConfirmedDecision,
} from '../../../packages/chatmanager/records';
import { requiredSession, snapshot, writable } from './context';

function taskMap(book: Requirement) {

  const tasks = new Map<string, Task>();

  for (const session of book.sessions) {
    for (const task of session.plan.tasks) {
      tasks.set(task.code, task);
    }
  }

  return tasks;
}

function checkDependencies(tasks: Map<string, Task>, updated: Task) {

  const pending = [...updated.needs];
  const visited = new Set<string>();

  for (const code of pending) {
    if (code === updated.code) {
      throw new Error('任务依赖不能形成循环。');
    }

    if (visited.has(code)) {
      continue;
    }

    const task = tasks.get(code);

    if (!task) {
      throw new Error('依赖必须来自同一需求内可用的计划。');
    }

    visited.add(code);
    pending.push(...task.needs);
  }
}

function checkReferences(book: Requirement, session: Session, task: Task) {

  for (const id of task.decisions) {
    const decision = book.decisions.find(matchesId.bind(null, id));

    if (!decision) {
      throw new Error('找不到关联的决定。');
    }

    if (stateOf(book, decision.owner) === 'trash') {
      throw new Error('关联决定已移入回收站，请先修正任务。');
    }

    if (decision.owner !== session.id) {
      if (!decision.bPublic) {
        throw new Error('不能引用其他分支的私有决定。');
      }
    }
  }
}

function availableTasks(book: Requirement) {

  const tasks = new Map<string, Task>();

  for (const session of book.sessions) {
    if (stateOf(book, session.id) === 'live') {
      for (const task of session.plan.tasks) {
        tasks.set(task.code, task);
      }
    }
  }

  return tasks;
}

export function appendTask(book: Requirement, session: Session, text: string) {

  const next = taskMap(book).size + 1;
  const code = 'T' + String(next).padStart(2, '0');
  session.plan.tasks.push({ code, text, acceptance: '', files: '', needs: [], decisions: [], version: 1 });
}

function requirePlan(session: Session) {

  if (session.stage !== '计划') {
    throw new Error('此操作只适用于计划会话。');
  }
}

export function editTask(book: Requirement, session: Session, change: Change) {

  requirePlan(session);
  const item = change.task;

  if (!item) {
    throw new Error('请填写任务。');
  }

  let code = item.code;

  if (!code) {
    appendTask(book, session, item.text);
    const created = session.plan.tasks.at(-1);

    if (created) {
      code = created.code;
    }
  }

  const rows = session.plan.tasks;
  const index = rows.findIndex(withCode.bind(null, code));

  if (index < 0) {
    throw new Error('此任务不属于当前计划。');
  }

  const version = item.code ? rows[index].version + 1 : 1;
  const task = { ...item, code, version, needs: [...new Set(item.needs)] };
  checkReferences(book, session, task);
  checkDependencies(availableTasks(book), task);
  rows[index] = task;
}

function withCode(code: string, task: Task) {

  return task.code === code;
}

export function confirmedLinks(book: Requirement, plan: Session, task: Task) {

  checkReferences(book, plan, task);
  const selected: ConfirmedDecision[] = [];

  for (const id of task.decisions) {
    const item = book.decisions.find(matchesId.bind(null, id));

    if (!item) {
      throw new Error('找不到关联的决定。');
    }

    if (item.state !== '已确认') {
      throw new Error('仍有关联决定尚未确认。');
    }

    selected.push({ id, time: item.time, text: item.text });
  }

  return selected;
}

export function confirmPlan(book: Requirement, session: Session, time: number, codes?: string[]) {

  requirePlan(session);

  if (!session.plan.tasks.length) {
    throw new Error('请先补充计划任务。');
  }

  const tasks = availableTasks(book);
  const selected: Task[] = [];
  const decisions = new Map<string, ConfirmedDecision>();

  for (const task of session.plan.tasks) {
    if (codes) {
      if (!codes.includes(task.code)) {
        continue;
      }
    }

    checkDependencies(tasks, task);
    selected.push(task);

    for (const item of confirmedLinks(book, session, task)) {
      decisions.set(item.id, item);
    }
  }

  if (codes) {
    if (!selected.length || selected.length !== codes.length) {
      throw new Error('请勾选本计划中的有效任务。');
    }
  }

  const version = session.confirmed.length + 1;
  const plan = structuredClone({ tasks: selected, conclusions: session.plan.conclusions });
  session.confirmed.push({ ...plan, version, time, decisions: [...decisions.values()] });
  return version;
}

function replaceNote(notes: Message[], note: Message) {

  const index = notes.findIndex(fromSameDiscussion.bind(null, note.source));

  if (index < 0) {
    notes.push(note);
  } else {
    notes[index] = note;
  }
}

function fromSameDiscussion(source: string, item: Message) {

  return item.source === source;
}

export function recordConclusion(book: Requirement, source: Session, message: Message) {

  if (source.stage === '讨论') {
    if (source.parent) {
      const parent = requiredSession(book, source.parent);

      if (parent.stage === '计划') {
        const note = snapshot(message, source.id, randomUUID(), message.time);
        let bPending = !parent.bEnabled;

        if (!bPending) {
          bPending = parent.pending.some(fromSameDiscussion.bind(null, source.id));
        }

        if (bPending) {
          replaceNote(parent.pending, note);
        } else {
          replaceNote(parent.plan.conclusions, note);
        }

        parent.modified = message.time;
      }
    }
  }
}

export function syncConclusion(book: Requirement, plan: Session, id: string) {

  requirePlan(plan);
  const index = plan.pending.findIndex(matchesId.bind(null, id));

  if (index < 0) {
    throw new Error('待同步的结论已变化。');
  }

  const item = plan.pending[index];
  writable(book, item.source);
  replaceNote(plan.plan.conclusions, item);
  plan.pending.splice(index, 1);
}
