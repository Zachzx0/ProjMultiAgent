import { z } from 'zod';
import type { ProjectResult, ProjectRun } from './project';
import { profileSchema, type Job, type Turn, type Profile, type Revision, type Evidence } from './work';

export const stages = ['讨论', '计划', '执行'];
export const outcomes = ['待确认', '已确认', '已否决'];

export interface NodeInfo {
  id: string;

  name: string;

  parent: string;

  stage: string;

  created: number;

  modified: number;

  state: string;

  bEnabled: boolean;

  activity?: string;
}

export interface Summary {
  id: string;

  name: string;

  created: number;

  modified: number;

  state: string;

  version: number;

  sessions: NodeInfo[];
}

export interface Message {
  id: string;

  text: string;

  kind: string;

  source: string;

  author: string;

  time: number;
}

export interface DecisionEdit {
  text: string;

  state: string;

  source: string;

  time: number;

  bPublic: boolean;
}

export interface Decision extends DecisionEdit {
  id: string;

  owner: string;

  history: DecisionEdit[];
}

export interface Task {
  code: string;

  text: string;

  acceptance: string;

  files: string;

  needs: string[];

  decisions: string[];

  version: number;
}

export interface Plan {
  tasks: Task[];

  conclusions: Message[];
}

export interface Confirmed extends Plan {
  time: number;

  version: number;

  decisions?: ConfirmedDecision[];
}

export interface ConfirmedDecision {
  id: string;

  text: string;

  time: number;
}

export interface Session extends NodeInfo {
  messages: Message[];

  runs?: ProjectRun[];

  plan: Plan;

  confirmed: Confirmed[];

  pending: Message[];

  basis: number;

  profile?: Profile;

  turns: Turn[];

  holds: string[];
}

export interface LogEntry {
  text: string;

  time: number;
}

export interface Requirement extends Summary {
  description: string;

  sessions: Session[];

  decisions: Decision[];

  log: LogEntry[];

  jobs: Job[];

  revision?: Revision;
}

export interface Draft {
  text: string;

  version: number;
}

export interface Focus {
  requirement: string;

  session: string;

  cursor: string;
}

export interface Library {
  records: Summary[];

  focus: Focus;

  book?: Requirement;

  draft: Draft;

  revision: number;
}

export interface Hit {
  id: string;

  session: string;

  title: string;

  text: string;
}

export interface Preview {
  title: string;

  text: string;

  token: string;

  names: string[];
}

export interface Lookup {
  project?: ProjectResult;

  hits?: Hit[];

  preview?: Preview;

  path?: string;

  next?: number;

  evidence?: Evidence;
}

const id = z.uuid();
const key = z.string().max(80);
const subject = z.string().trim().min(1).max(80);
const content = z.string().max(16000);
const task = z.strictObject({
  code: key, text: z.string().trim().min(1).max(4000), acceptance: content, files: content,
  needs: z.array(key).max(150), decisions: z.array(id).max(150),
});

export const changeSchema = z.strictObject({
  op: z.literal('change'), binding: id, id, requirement: key, version: z.number().int().nonnegative(),
  action: z.enum([
    'new', 'rename', 'archive', 'trash', 'restore', 'enable', 'disable', 'session', 'send',
    'decision', 'publish', 'task', 'confirm', 'synchronize', 'import',
    'configure', 'fork', 'ask', 'stop', 'launch', 'control', 'revision', 'acknowledge',
  ]),
  session: key.default(''), name: subject.optional(), description: content.optional(),
  stage: z.enum(['讨论', '计划', '执行']).optional(), text: content.optional(), target: key.default(''),
  quote: z.string().max(4000).optional(), token: key.default(''), task: task.optional(),
  state: z.enum(['待确认', '已确认', '已否决']).optional(), bPublic: z.boolean().optional(),
  draftVersion: z.number().int().nonnegative().optional(),
  profile: profileSchema.optional(), codes: z.array(key).max(150).optional(),
  operation: z.enum([
    'pause', 'resume', 'hold', 'continue', 'apply', 'deny', 'accept', 'reject', 'retry', 'skip',
    'expand', 'decline', 'verify', 'refresh', 'recheck', 'begin', 'abandon', 'original', 'replace', 'transfer',
  ]).optional(),
  recipient: id.optional(),
  attempt: key.optional(), files: content.optional(), bExclusive: z.boolean().optional(),
});

export const draftSchema = z.strictObject({
  op: z.literal('draft'), binding: id, id, requirement: id, session: id,
  version: z.number().int().nonnegative(), text: content,
});

export const focusSchema = z.strictObject({
  op: z.literal('focus'), binding: id, requirement: key, session: key,
});

export const querySchema = z.strictObject({
  op: z.literal('query'), binding: id, cursor: id,
  kind: z.enum(['search', 'preview', 'exportPreview', 'export', 'history', 'transcript', 'excerpt', 'dismiss', 'evidence']),
  target: z.string().max(250).default(''), text: content.default(''), token: key.default(''),
  offset: z.number().int().nonnegative().default(0),
});

export const scopeSchema = z.strictObject({
  op: z.literal('context'), binding: id, cursor: id,
  kind: z.enum(['list', 'search', 'entry', 'materials']), text: z.string().max(500).default(''),
});

export type Change = z.output<typeof changeSchema>;
export type SaveDraft = z.output<typeof draftSchema>;
export type Query = z.output<typeof querySchema>;
export type ContextRequest = z.output<typeof scopeSchema>;

export function sessionById(book: Summary, id: string) {

  return book.sessions.find(matchesId.bind(null, id));
}

export function matchesId(id: string, item: { id: string }) {

  return item.id === id;
}

export function liveChildOf(parent: string, item: NodeInfo) {

  let bVisible = false;

  if (item.parent === parent) {
    bVisible = item.state === 'live';
  }

  return bVisible;
}

export function lineage(book: Summary, id: string) {

  const rows: NodeInfo[] = [];
  const seen = new Set<string>();
  let current = id;

  while (current) {
    const item = sessionById(book, current);

    if (!item) {
      throw new Error('会话关系无效，请刷新。');
    }

    if (seen.has(current)) {
      throw new Error('会话关系无效，请刷新。');
    }

    rows.push(item);
    seen.add(current);
    current = item.parent;
  }

  return rows;
}

export function stateOf(book: Summary, id: string) {

  let state = book.state;

  for (const row of lineage(book, id)) {
    if (row.state === 'trash') {
      state = 'trash';
      break;
    }

    if (state === 'live') {
      state = row.state;
    }
  }

  return state;
}

export function subtree(book: Summary, id: string) {

  const nodes: NodeInfo[] = [];

  for (const item of book.sessions) {
    let bInclude = !id;

    if (id) {
      bInclude = lineage(book, item.id).some(matchesId.bind(null, id));
    }

    if (bInclude) {
      nodes.push(item);
    }
  }

  return nodes;
}

const priorities = [
  '待讨论', '讨论中', '计划中', '已结束', '待执行', '等待文件', '等待依赖', '已暂停', '执行中', '正在暂停',
  '待复核', '失败', '需返工', '待确认范围', '等待授权', '待验收', '待核对',
];

export function phaseOf(book: Summary) {

  let phase = '待讨论';

  for (const item of book.sessions) {
    if (stateOf(book, item.id) !== 'live') {
      continue;
    }

    if (!item.bEnabled) {
      continue;
    }

    let candidate = '讨论中';

    if (item.stage === '执行') {
      candidate = item.activity || '待执行';
    } else if (item.stage === '计划') {
      candidate = '计划中';
    }

    if (priorities.indexOf(candidate) > priorities.indexOf(phase)) {
      phase = candidate;
    }
  }

  if (book.state === 'archive') {
    phase = '已归档';
  } else if (book.state === 'trash') {
    phase = '回收站';
  }

  return phase;
}
