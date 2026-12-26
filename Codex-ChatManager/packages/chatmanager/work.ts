import { z } from 'zod';
import type { Task } from './records';

export const providers = ['Codex', 'Antigravity'];
export const profileSchema = z.strictObject({
  tool: z.enum(['Codex', 'Antigravity']),
  model: z.string().min(1).max(160),
  effort: z.string().max(32),
  mode: z.string().max(32),
});
export type Profile = z.output<typeof profileSchema>;

export interface ModelChoice {
  id: string;

  name: string;

  efforts: string[];

  preferred: string;
}

export interface Capability {
  tool: string;

  status: string;

  models: ModelChoice[];

  modes: string[];

  preferred: string;

  error: string;
}

export interface Preferences {
  revision: number;

  profiles: Record<string, Profile>;
}

export interface Agents extends Preferences {
  available: Capability[];

  theme: string;

  warning: string;
}

export interface Turn {
  id: string;

  inspections?: string[];

  profile: Profile;

  source: string;

  code: string;

  status: string;

  native: string;

  round: string;

  started: number;

  sent: number;

  ended: number;

  summary: string;

  caller: string;

  stopped: number;

  bDispatched: boolean;
}

export interface FileVersion {
  path: string;

  key: string;

  identity: string;

  parent?: { path: string; identity: string };

  digest: string;

  bPresent: boolean;
}

export interface Diff {
  path: string;

  from: string;

  to: string;

  before: string;

  after: string;
}

export interface Evidence {
  id: string;

  files: Diff[];

  check: string;
}

export interface Attempt {
  id: string;

  owner: string;

  time: number;

  version: number;

  before: FileVersion[];

  after: FileVersion[];

  files: string[];

  check: string;

  approval: string;

  approvalTime: number;

  bWriteApproved: boolean;

  evidence: string;

  reviews: string[];

  prior: string[];
}

export interface Job {
  task: Task;

  owner: string;

  origin: string;

  basis: number;

  granted: number;

  author: string;

  status: string;

  reason: string;

  scope: string[];

  baseline: FileVersion[];

  protectedFiles: FileVersion[];

  attempts: Attempt[];

  holds: string[];

  transfer: string;

  instruction: string;

  requested: string[];

  bExclusive: boolean;

  bUnreviewed: boolean;

  bReviewExisting: boolean;
}

export interface Revision {
  id: string;

  bWhole: boolean;

  scope: string[];

  reason: string;

  state: string;
}

export const probeSchema = z.strictObject({
  op: z.literal('probe'), binding: z.uuid(), tool: z.enum(['Codex', 'Antigravity']),
});
export const themeSchema = z.strictObject({
  op: z.literal('theme'), binding: z.uuid(), value: z.enum(['host', 'dark', 'light', 'ocean', 'forest', 'contrast']),
});
export const preferenceSchema = z.strictObject({
  op: z.literal('defaults'), binding: z.uuid(), id: z.uuid(), version: z.number().int().nonnegative(),
  stage: z.enum(['讨论', '计划', '执行']), profile: profileSchema.optional(),
});
export const bufferSchema = z.strictObject({
  op: z.literal('buffers'), binding: z.uuid(), paths: z.array(z.string().max(4096)).max(4096),
});

export function unavailable(tool: string): Capability {

  return { tool, status: '未检测', models: [], modes: [], preferred: '', error: '' };
}

export function sameModel(id: string, model: ModelChoice) {

  return model.id === id;
}

export function requireChoice(capability: Capability, profile: Profile) {

  if (capability.status !== '就绪') {
    throw new Error(capability.error || '请先在工具设置中检测模型。');
  }

  if (profile.tool !== capability.tool) {
    throw new Error('工具不匹配，未发送。');
  }

  const model = capability.models.find(sameModel.bind(null, profile.model));

  if (!model) {
    throw new Error('工具没有提供已选模型。请重新选择，不会自动更换。');
  }

  if (model.efforts.length) {
    if (!model.efforts.includes(profile.effort)) {
      throw new Error('该模型不支持所选推理强度。');
    }
  } else if (profile.effort) {
    throw new Error('该模型无法单独设置推理强度。');
  }

  if (!capability.modes.includes(profile.mode)) {
    throw new Error('该工具没有提供所选模式。');
  }
}

export function isWorking(turn: Turn) {

  return ['准备中', '运行中', '正在暂停'].includes(turn.status);
}

export function currentTurn(turns: Turn[]) {

  return turns.find(isWorking);
}

export function byCode(code: string, job: Job) {

  return job.task.code === code;
}

export function ownedBy(id: string, job: Job) {

  return job.owner === id;
}

export function blocksQueue(job: Job) {

  return ['执行中', '正在暂停', '等待授权', '写入中', '待验收', '待核对', '需返工', '失败', '待确认范围', '待复核'].includes(job.status);
}
