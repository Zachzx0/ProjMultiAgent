import { createHash } from 'node:crypto';
import {
  lineage, matchesId, stateOf, subtree, type ContextRequest, type Hit, type Message,
  type Preview, type Requirement, type Session, type Plan, type Decision,
} from '../../../packages/chatmanager/records';

export function digest(value: unknown) {

  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function requiredSession(book: Requirement, id: string) {

  const session = book.sessions.find(matchesId.bind(null, id));

  if (!session) {
    throw new Error('会话不可用。');
  }

  return session;
}

export function writable(book: Requirement, id: string) {

  if (stateOf(book, id) !== 'live') {
    throw new Error('归档或回收站中的内容只读，请先恢复。');
  }

  const session = requiredSession(book, id);

  if (!session.bEnabled) {
    throw new Error('会话已禁用，请先启用。');
  }

  return session;
}

function publicDecision(book: Requirement, item: Decision) {

  let bShared = false;

  if (item.bPublic) {
    if (item.state === '已确认') {
      bShared = stateOf(book, item.owner) !== 'trash';
    }
  }

  return bShared;
}

function sharedFacts(book: Requirement) {

  const hits: Hit[] = [{ id: book.id, session: '', title: '需求说明', text: book.description }];

  for (const item of book.decisions) {
    if (publicDecision(book, item)) {
      hits.push({ id: item.id, session: '', title: '需求决定', text: item.text });
    }
  }

  return hits;
}

function hit(session: Session, id: string, text: string): Hit {

  return { id, session: session.id, title: session.name, text };
}

function planMaterials(owner: Session, plan: Plan, version: number, bIncludeConclusions: boolean) {

  const rows: Hit[] = [];
  const label = version ? '已确认 v' + version : '草稿';
  const title = owner.name + ' · ' + label;
  const prefix = owner.id + '/' + version + '/';

  for (const task of plan.tasks) {
    const text = [task.code, task.text, task.acceptance, task.files, task.needs.join(' ')].join('\n');
    rows.push({ id: prefix + task.code, session: owner.id, title, text });
  }

  if (bIncludeConclusions) {
    for (const conclusion of plan.conclusions) {
      rows.push({ id: prefix + conclusion.id, session: owner.id, title, text: conclusion.text });
    }
  }

  return rows;
}

function executionMaterials(book: Requirement, current: Session) {

  const rows: Hit[] = [];
  const seen = new Set<string>();

  for (const job of book.jobs) {
    if (job.owner !== current.id) {
      continue;
    }

    const plan = requiredSession(book, job.origin);
    const frozen = plan.confirmed[job.basis - 1];

    if (frozen) {
      const selection = { tasks: [job.task], conclusions: frozen.conclusions };

      for (const row of planMaterials(plan, selection, job.basis, true)) {
        if (!seen.has(row.id)) {
          rows.push(row);
          seen.add(row.id);
        }
      }
    }
  }

  if (!rows.length && current.basis > 0) {
    const parent = requiredSession(book, current.parent);
    const confirmed = parent.confirmed[current.basis - 1];

    if (confirmed) {
      rows.push(...planMaterials(parent, confirmed, current.basis, true));
    }
  }

  return rows;
}

function startup(book: Requirement, current: Session) {

  const rows = sharedFacts(book);

  for (const message of current.messages) {
    if (message.kind === '引用') {
      rows.push(hit(current, message.id, message.text));
    }
  }

  if (current.stage === '计划') {
    for (const decision of book.decisions) {
      if (decision.owner === current.id) {
        if (!decision.bPublic) {
          rows.push(hit(current, decision.id, decision.state + ' · ' + decision.text));
        }
      }
    }

    rows.push(...planMaterials(current, current.plan, 0, true));
    const latest = current.confirmed.at(-1);

    if (latest) {
      rows.push(...planMaterials(current, latest, latest.version, true));
    }
  } else if (current.stage === '执行') {
    rows.push(...executionMaterials(book, current));
  }

  return rows;
}

function branchFacts(book: Requirement, current: Session, allowed: Session[]) {

  const rows = sharedFacts(book);

  if (current.stage === '执行') {
    rows.push(...executionMaterials(book, current));
  }

  for (const session of allowed) {
    rows.push(hit(session, session.id, session.name));

    for (const message of session.messages) {
      rows.push(hit(session, message.id, message.text));
    }

    // 下级讨论自动写回的结论保留在来源计划内，兄弟分支只能读取另行发布的快照。
    if (current.stage !== '执行') {
      if (session.stage === '计划') {
        rows.push(...planMaterials(session, session.plan, 0, session.id === current.id));
      }
    }

    for (const item of book.decisions) {
      if (item.owner === session.id) {
        if (!publicDecision(book, item)) {
          rows.push(hit(session, item.id, item.state + ' · ' + item.text));
        }
      }
    }
  }

  return rows;
}

export function fuzzyMatch(query: string, value: string) {

  let position = 0;
  const corpus = value.toLowerCase();
  let bMatch = true;

  for (const letter of query.trim().toLowerCase()) {
    const next = corpus.indexOf(letter, position);

    if (next < 0) {
      bMatch = false;
      break;
    }

    position = next + letter.length;
  }

  return bMatch;
}

function hitMatches(query: string, item: Hit) {

  return fuzzyMatch(query, item.text);
}

// 只接收服务端绑定的会话。先裁定路径，再构造纯文本材料。来源标识、编辑历史和路径不进入结果。
export function contextFor(book: Requirement, session: string, request: ContextRequest) {

  const current = writable(book, session);
  const allowed: Session[] = [];

  for (const node of lineage(book, session)) {
    allowed.push(requiredSession(book, node.id));
  }

  let hits: Hit[] = [];

  if (request.kind === 'list') {
    for (const item of allowed) {
      hits.push(hit(item, item.id, item.stage));
    }
  } else if (request.kind === 'materials') {
    hits = startup(book, current);
  } else {
    const facts = branchFacts(book, current, allowed);

    if (request.kind === 'entry') {
      const row = facts.find(matchesId.bind(null, request.text));

      if (row) {
        hits.push(row);
      }
    } else {
      hits = facts.filter(hitMatches.bind(null, request.text)).slice(-80);
    }
  }

  return hits;
}

export function nearestDiscussion(book: Requirement, source: Session) {

  let target = '';

  for (const item of lineage(book, source.parent)) {
    if (item.stage === '讨论') {
      target = item.id;
      break;
    }
  }

  if (!target) {
    throw new Error('没有上级讨论，无法推送。');
  }

  return writable(book, target);
}

export function conclusionOf(source: Session, id: string) {

  const message = source.messages.find(matchesId.bind(null, id));

  if (!message) {
    throw new Error('请选择本会话的结论。');
  }

  if (message.kind !== '结论') {
    throw new Error('只能推送明确记录的结论。');
  }

  return message;
}

export function sharePreview(book: Requirement, id: string, message: string): Preview {

  const source = writable(book, id);
  const target = nearestDiscussion(book, source);
  const conclusion = conclusionOf(source, message);
  const names: string[] = [];
  const ids: string[] = [];

  for (const item of subtree(book, target.id)) {
    if (stateOf(book, item.id) === 'live') {
      names.push(item.name + ' · ' + item.id.slice(0, 6));
      ids.push(item.id);
    }
  }

  return {
    title: target.name + ' · ' + target.id.slice(0, 6), text: conclusion.text, names,
    token: digest([book.id, book.version, id, message, target.id, ids, conclusion.text]),
  };
}

function formatPlan(plan: Plan) {

  const parts: string[] = [];

  for (const task of plan.tasks) {
    parts.push('- ' + task.code + ' ' + task.text);

    if (task.acceptance) {
      parts.push('  - 验收条件　' + task.acceptance);
    }

    if (task.files) {
      parts.push('  - 预计范围　' + task.files);
    }

    if (task.needs.length) {
      parts.push('  - 依赖　' + task.needs.join('、'));
    }
  }

  for (const message of plan.conclusions) {
    parts.push('- ' + message.text);
  }

  return parts;
}

export function markdown(book: Requirement) {

  const lines = ['# ' + book.name, '', book.description, '', '## 已确认的需求决定', ''];

  for (const item of book.decisions.filter(publicDecision.bind(null, book))) {
    lines.push('- ' + item.text);
  }

  for (const session of book.sessions) {
    if (stateOf(book, session.id) === 'trash') {
      continue;
    }

    const plan = session.confirmed.at(-1);

    if (plan) {
      lines.push('', '## ' + session.name + ' · 已确认 v' + plan.version, '', ...formatPlan(plan));
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function snapshot(message: Message, source: string, id: string, time: number): Message {

  return { id, time, source, text: message.text, kind: '共享结论', author: '讨论同步' };
}
