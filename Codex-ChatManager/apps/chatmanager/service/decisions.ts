import { randomUUID } from 'node:crypto';
import {
  matchesId, type Change, type Decision, type Message, type Requirement, type Session,
} from '../../../packages/chatmanager/records';
import { requiredSession } from './context';

function savePrior(item: Decision) {

  const { state, text, source, time, bPublic } = item;
  item.history.push({ state, text, source, time, bPublic });
}

function suggestions(text: string) {

  const result: string[] = [];
  const lines = text.split(/\r?\n|[；;]/);
  const header = /^建议[：:]?\s*$/;

  for (const line of lines) {
    const part = line.trim();

    if (header.test(part)) {
      continue;
    }

    const match = /^(?:建议[：:]|[1-9一二三四五六七八九][、.．)）])\s*(.+)$/.exec(part);

    if (match) {
      result.push(match[1]);
    } else if (part) {
      result.length = 0;
      break;
    }
  }

  return result;
}

const wording = new Map([
  ['可以', '已确认'], ['同意', '已确认'], ['确认', '已确认'], ['通过', '已确认'],
  ['再考虑', '待确认'], ['待定', '待确认'], ['先保留', '待确认'],
  ['不要做', '已否决'], ['不同意', '已否决'], ['否决', '已否决'], ['不做', '已否决'],
]);

function byOwner(owner: string, item: Decision) {

  return item.owner === owner;
}

function latestSuggestions(book: Requirement, session: Session) {

  const local = book.decisions.filter(byOwner.bind(null, session.id));
  const rows: Decision[] = [];
  const last = local.at(-1);

  if (last) {
    const key = last.history[0] ?? last;

    for (const item of local) {
      const original = item.history[0] ?? item;

      if (original.source === key.source) {
        rows.push(item);
      }
    }
  }

  return rows;
}

function userVerdicts(text: string, count: number) {

  const updates = new Map<number, string>();
  const parts = text.replace(/[。！!]$/, '').split(/[，,；;\n]/);

  for (const line of parts) {
    const match = /^(?:第([1-9一二三四五六七八九])项\s*)?([^\s]+)$/.exec(line.trim());

    if (!match) {
      updates.clear();
      break;
    }

    let index = 0;

    if (match[1]) {
      index = '一二三四五六七八九'.indexOf(match[1]);

      if (index < 0) {
        index = Number(match[1]) - 1;
      }
    } else if (count !== 1) {
      updates.clear();
      break;
    }

    const state = wording.get(match[2]);

    if (!state) {
      updates.clear();
      break;
    }

    if (index >= count) {
      updates.clear();
      break;
    }

    if (updates.has(index)) {
      updates.clear();
      break;
    }

    updates.set(index, state);
  }

  return updates;
}

export function recordVerdicts(book: Requirement, session: Session, message: Message) {

  const options = suggestions(message.text);

  if (options.length) {
    for (const text of options) {
      book.decisions.push({
        id: randomUUID(), owner: session.id, text, source: message.id,
        time: message.time, state: '待确认', bPublic: false, history: [],
      });
    }
  } else {
    const list = latestSuggestions(book, session);
    const updates = userVerdicts(message.text, list.length);

    for (const [index, state] of updates) {
      const decision = list[index];
      savePrior(decision);
      decision.state = state;
      decision.source = message.id;
      decision.time = message.time;
    }
  }
}

export function editDecision(book: Requirement, command: Change, time: number) {

  const text = (command.text ?? '').trim();
  const { state, bPublic, session, target } = command;

  if (!text || !state) {
    throw new Error('请填写决定并选择状态。');
  }

  if (bPublic === undefined) {
    throw new Error('请选择可见范围。');
  }

  if (!session) {
    if (!bPublic) {
      throw new Error('分支决定需要所属会话。');
    }
  } else {
    requiredSession(book, session);
  }

  if (target) {
    const item = book.decisions.find(matchesId.bind(null, target));

    if (!item) {
      throw new Error('找不到这条决定。');
    }

    if (item.owner !== session) {
      throw new Error('找不到这条决定。');
    }

    savePrior(item);
    Object.assign(item, { text, state, bPublic, source: '手动修改', time });
  } else {
    book.decisions.push({
      id: command.id, owner: session, text, state, bPublic, source: '手动添加', time, history: [],
    });
  }
}
