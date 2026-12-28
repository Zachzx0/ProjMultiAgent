import { z } from 'zod';
import { projectRequest } from './project';
import {
  changeSchema, draftSchema, focusSchema, querySchema, scopeSchema, type Library, type Lookup,
} from './records';

import { probeSchema, preferenceSchema, bufferSchema, themeSchema, type Agents } from './work';

export const PROTOCOL = 5;
export const VERSION = '0.7.0';
export const EDITOR = 'VS Code';
export const DESKTOP = 'Codex';

export const idSchema = z.uuid();

export const editSchema = z.strictObject({
  op: z.enum(['create', 'message', 'review', 'scope', 'decide']),
  id: idSchema,
  binding: idSchema,
  topic: idSchema.optional(),
  text: z.string().trim().min(1).max(2000).optional(),
  target: idSchema.optional(),
  result: z.enum(['confirm', 'cancel']).optional(),
});

export const directorySchema = z.string().trim().min(1).max(4096);

const operation = z.object({ op: z.string() });
const catalog = z.strictObject({ op: z.literal('catalog') });
const grant = z.strictObject({ op: z.literal('grant'), path: directorySchema, project: idSchema.optional() });
const createProject = z.strictObject({
  op: z.literal('createProject'),
  name: z.string().trim().min(1).max(120),
  path: z.string().trim().max(4096),
  bNewFolder: z.boolean(),
});
const upgradeProject = z.strictObject({
  op: z.literal('upgradeProject'), binding: idSchema, path: directorySchema, bNewFolder: z.boolean(),
});
const choose = z.strictObject({ op: z.literal('choose'), project: idSchema });
const bound = z.strictObject({ op: z.enum(['leave', 'read']), binding: idSchema });

export interface Edit {
  op: string;

  id: string;

  binding: string;

  topic?: string;

  text?: string;

  target?: string;

  result?: string;
}

export function parseDesktopCommand(input: unknown): Record<string, unknown> {

  const { op } = operation.parse(input);
  let command: Record<string, unknown>;

  if (op === 'catalog') {
    command = catalog.parse(input);
  } else if (op === 'createProject') {
    command = createProject.parse(input);
  } else if (op === 'upgradeProject') {
    command = upgradeProject.parse(input);
  } else if (op === 'grant') {
    command = grant.parse(input);
  } else if (op === 'choose') {
    command = choose.parse(input);
  } else if (op === 'read' || op === 'leave') {
    command = bound.parse(input);
  } else if (op === 'theme') {
    command = themeSchema.parse(input);
  } else if (op === 'probe') {
    command = probeSchema.parse(input);
  } else if (op === 'defaults') {
    command = preferenceSchema.parse(input);
  } else if (op === 'buffers') {
    command = bufferSchema.parse(input);
  } else if (op === 'change') {
    command = changeSchema.parse(input);
  } else if (op === 'focus') {
    command = focusSchema.parse(input);
  } else if (op === 'draft') {
    command = draftSchema.parse(input);
  } else if (op === 'context') {
    command = scopeSchema.parse(input);
  } else if (op === 'project') {
    command = projectRequest.parse(input);
  } else if (op === 'query') {
    command = querySchema.parse(input);
  } else {
    command = editSchema.parse(input);
  }

  return command;
}

export interface Project {
  pendingCount?: number;

  bStandalone: boolean;

  id: string;

  path: string;

  name: string;

  bApproved: boolean;
}

export interface Entry {
  id: string;

  topic: string;

  kind: string;

  text: string;

  target: string;

  result: string;

  author: string;

  time: number;

  revision: number;
}

export interface Snapshot {
  project: Project;

  library: Library;

  agents: Agents;

  binding: string;

  entries: Entry[];

  editors: number;

  desktops: number;

  revision: number;

  lastChange: string;
}

export interface View {
  instance: string;

  lookup?: Lookup;

  pid: number;

  projects: Project[];

  current?: Snapshot;

  suggested?: string;

  receipt?: string;
}

export interface Envelope {
  request: string;

  data?: View;

  error?: string;
}

export function errorText(error: unknown) {

  let message = '操作失败，请检查本机后台。';

  if (error instanceof z.ZodError) {
    message = '请求格式不正确，请重新打开面板。';
  } else if (error instanceof Error) {
    message = error.message;
  }

  return message;
}
