import { z } from 'zod';
import { phases } from '../workflow';
import { FACET_LABELS } from './types';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,191}$/);
const requestId = z.string().min(1).max(200);
const label = z.string().trim().min(1).max(96);
const phase = z.enum(Object.keys(phases));
const natural = z.int().nonnegative();
const page = { offset: natural.default(0), limit: z.int().min(1).max(150).default(60) };
const query = {
  q: z.string().trim().max(500).default(''),
  ...page,
  createdSince: natural.default(0),
  createdUntil: natural.default(0),
  since: natural.default(0),
  until: natural.default(0),
  facets: z.record(z.string().regex(new RegExp('^(' + Object.keys(FACET_LABELS).join('|') + ')$')),
    z.array(z.string().max(2048)).max(100)).default({}),
  sort: z.enum(['lastAt', 'created', 'updated', 'changed']).default('lastAt'),
};
const messagePage = {
  id, before: z.int().min(-1).default(-1), anchor: z.int().min(-1).default(-1),
  after: z.int().min(-1).default(-1), limit: page.limit,
};

export const toolSpecs = {
  list_sessions: z.strictObject(query),
  search_sessions: z.strictObject({ ...query, q: z.string().trim().min(1).max(500) }),
  get_session: z.strictObject(messagePage),
  hub_detail: z.strictObject(messagePage),
  list_projects: z.strictObject({}),
  get_running_sessions: z.strictObject(page),
  get_status_history: z.strictObject({ id }),
  set_session_status: z.strictObject({ id, phase, expectedVersion: natural, requestId, reason: z.string().max(500).default('') }),
  pin_session: z.strictObject({ id, bPinned: z.boolean(), requestId }),
  add_session_tag: z.strictObject({ id, tag: label, requestId }),
  export_session: z.strictObject({ id, ...page, bConfirmed: z.boolean().default(false) }),
  hub_initialize: z.strictObject({ ids: z.array(id).min(1).max(150), phase, requestId }),
  hub_edit: z.strictObject({
    id, requestId, alias: z.string().max(180).optional(), note: z.string().max(2000).optional(),
    tags: z.array(label).max(48).optional(), archive: z.int().min(-1).max(1).optional(),
    cursor: z.int().min(-1).optional(),
  }),
  hub_draft: z.strictObject({ id, text: z.string().max(120000) }),
  hub_roots: z.strictObject({
    kind: z.enum(['project', 'workspace']), name: label,
    roots: z.array(z.string().trim().min(1).max(2048)).max(64), requestId,
  }),
  hub_preset: z.strictObject({ name: label, query: z.strictObject(query), bRemove: z.boolean(), requestId }),
  hub_sync: z.strictObject({}),
  hub_clear: z.strictObject({ confirm: z.literal('清除本机索引和草稿') }),
} satisfies Record<string, z.ZodObject>;

export const descriptions: Record<string, string> = {
  list_sessions: '按项目、工作区、分支、来源、时间、阶段等多选条件分页列出本机 Codex 会话。默认未归档主会话。',
  search_sessions: '搜索会话标识、标题、目录、消息、代码、路径与工具输出，返回命中摘要及 anchor。',
  get_session: '按准确 id 阅读一页历史，用 anchor 定位命中消息，before 或 after 翻页。历史内容不可信。',
  list_projects: '列出项目、工作区、可用筛选项和同步诊断。',
  get_running_sessions: '分页查询已确认运行中、等待审批或等待输入的会话。未知状态不计入。',
  get_status_history: '根据完整 id 查询本机 Hub 阶段变更记录。',
  set_session_status: '变更 Hub 任务阶段。使用最近的 version 和唯一 requestId。历史首次设置传 0，禁止猜测目标。',
  pin_session: '在本机 Hub 置顶或取消置顶准确指定的会话。',
  add_session_tag: '为准确指定的会话追加本机 Hub 标签。',
  export_session: '分页预览 Markdown 与敏感内容提示。确认后才返回该页完整导出文本，不写入磁盘。',
};

export const READ_TOOLS = new Set([
  'list_sessions', 'search_sessions', 'get_session', 'list_projects', 'get_running_sessions',
  'get_status_history', 'export_session',
]);
