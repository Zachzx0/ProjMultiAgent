import type { Workflow } from '../workflow';

export interface NativeSession {
  id: string;

  title: string;

  cwd: string;

  source: string;

  origin: string;

  model: string;

  branch: string;

  repo: string;

  worktree: string;

  parent: string;

  created: number;

  updated: number;

  bArchived: boolean;

  path: string;
}

export interface Summary extends NativeSession, Workflow {
  lastAt: number;

  summary: string;

  runtime: string;

  confirmed: number;

  bPinned: boolean;

  bNativeArchived: boolean;

  tags: string[];

  note: string;

  unread: number;

  hit: string;

  anchor: number;

  project: string;

  mainWorkspace: string;

  sources: string;
}

export interface Entry {
  seq: number;

  time: number;

  role: string;

  text: string;
}

export interface History extends Workflow {
  previous: string;

  actor: string;

  reason: string;

  requestId: string;
}

export interface Detail {
  session: Summary;

  messages: Entry[];

  history: History[];

  bEarlier: boolean;

  bLater: boolean;

  draft: string;
}

export interface Query {
  q: string;

  facets: Record<string, string[]>;

  sort: string;

  offset: number;

  limit: number;

  createdSince: number;

  createdUntil: number;

  since: number;

  until: number;
}

export interface ResultPage {
  sessions: Summary[];

  total: number;
}

export interface Roots {
  name: string;

  roots: string[];
}

export interface Preset {
  name: string;

  query: Query;
}

export interface Catalog {
  projects: Roots[];

  workspaces: Roots[];

  facets: Record<string, string[]>;

  saved: Preset[];

  diagnostics: string[];

  checkedFiles?: number;

  totalFiles?: number;

  bScanning: boolean;

  bDemo: boolean;

  count: number;
}

export function defaultQuery(): Query {

  return { q: '', sort: 'lastAt', offset: 0, limit: 60, facets: {}, createdSince: 0, createdUntil: 0, since: 0, until: 0 };
}

export function blankSession(id: string): NativeSession {

  return {
    id, title: '', cwd: '', source: '', origin: '', model: '', branch: '', repo: '', worktree: '',
    parent: '', created: 0, updated: 0, bArchived: false, path: '',
  };
}

export const SESSION_FILTERS: Record<string, string> = {
  mainWorkspace: '主工作区', repo: 'Git 仓库', source: '会话来源', phase: '任务阶段', runtime: '运行状态',
};

export const FACET_LABELS: Record<string, string> = {
  ...SESSION_FILTERS, project: '项目', workspace: '工作区', cwd: '目录及子目录', branch: '分支',
  worktree: '工作树', model: '模型',
  agent: '主子会话', archive: '归档', tag: '标签', pin: '置顶', read: '已读情况',
};

export const SORT_NAMES: Record<string, string> = {
  lastAt: '激活时间', created: '创建时间',
};
