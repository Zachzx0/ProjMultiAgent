import { z } from 'zod';

export const maxSourceLine = 4 * 1024 * 1024;

export const inspection = z.strictObject({
  kind: z.enum(['list', 'read', 'find', 'search', 'status', 'diff', 'staged', 'log', 'branches', 'remotes', 'recipes']),
  path: z.string().trim().max(1024).default(''),
  text: z.string().trim().max(180).default(''),
  line: z.number().int().min(1).max(maxSourceLine).default(1),
});

export const projectIntent = z.strictObject({
  action: z.enum(['build', 'test', 'commit', 'push']),
  recipe: z.string().trim().max(120).default(''),
  folder: z.string().trim().max(1024).default(''),
  files: z.array(z.string().min(1).max(1024)).max(32).default([]),
  message: z.string().trim().max(2000).default(''),
  remote: z.string().trim().max(128).default(''),
  branch: z.string().trim().max(250).default(''),
});

export const projectRequest = z.strictObject({
  op: z.literal('project'), binding: z.uuid(), cursor: z.uuid(),
  phase: z.enum(['inspect', 'prepare', 'poll', 'confirm', 'dismiss', 'cancel']),
  query: inspection.optional(),
  intent: projectIntent.optional(),
  token: z.uuid().optional(),
  action: z.enum(['build', 'test', 'commit', 'push']).optional(),
});

export type Inspection = z.output<typeof inspection>;
export type ProjectIntent = z.output<typeof projectIntent>;
export type ProjectRequest = z.output<typeof projectRequest>;

export interface RecipeInfo {
  id: string;

  action: string;

  label: string;

  detail: string;
}

export interface SourceMatch {
  path: string;

  line: number;

  excerpt: string;
}

export interface ProjectResult {
  text: string;

  nextLine?: number;

  matches?: SourceMatch[];

  bLimited?: boolean;

  choices?: string[];

  recipes?: RecipeInfo[];

  token?: string;

  pending?: string;

  action?: string;
}

export interface ProjectRun {
  id: string;

  action: string;

  label: string;

  host: string;

  started: number;

  ended: number;

  status: string;

  output: string;

  task: string;
}

export function actionName(action: string) {

  const names: Record<string, string> = { build: '编译', test: '测试', commit: '提交', push: '推送' };
  return names[action] ?? '项目操作';
}
