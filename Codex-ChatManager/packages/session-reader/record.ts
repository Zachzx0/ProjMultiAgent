import { createHash } from 'node:crypto';
import { blankSession, type Entry, type NativeSession } from '../protocol/types';

export type RecordData = Record<string, unknown>;

export function object(value: unknown): RecordData {

  let row: RecordData = {};

  if (value !== null) {
    if (typeof value === 'object') {
      row = value as RecordData;
    }
  }

  return row;
}

export function string(value: unknown): string {

  return typeof value === 'string' ? value : '';
}

export function timestamp(value: unknown) {

  let time = 0;

  if (typeof value === 'number') {
    time = value > 1e12 ? value : value * 1000;
  } else if (typeof value === 'string') {
    time = Date.parse(value);
  }

  return Number.isFinite(time) ? Math.trunc(time) : 0;
}

export function validId(value: string) {

  return /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,191}$/.test(value);
}

function sourceName(origin: string, kind: unknown) {

  const value = origin.toLowerCase();
  const raw = string(kind).toLowerCase();
  let source = '';

  if (/codex[_ -]?(?:work[_ -]?)?desktop|chatgpt[_ -]?desktop|codex_app\b/.test(value)) {
    source = '桌面端';
  } else if (/codex[_ -]?vscode|openai\.chatgpt|visual studio code/.test(value)) {
    source = 'VS Code';
  } else if (/codex[_ -]?(cli|exec)|^codex-tui/.test(value)) {
    source = '命令行';
  } else if (['cli', 'exec'].includes(raw)) {
    source = '命令行';
  } else if (value === 'codex_hub') {
    source = 'Codex Hub';
  } else if (raw === 'appserver') {
    source = 'App Server';
  }

  return source;
}

function parentId(data: RecordData) {

  const source = object(data.source);
  const agent = object(source.subagent ?? source.subAgent);
  const spawn = object(agent.thread_spawn ?? agent.threadSpawn);
  let parent = string(data.parentThreadId ?? data.parent_thread_id ?? spawn.parent_thread_id ?? spawn.parentThreadId);

  if (!parent) {
    if ('subagent' in source || 'subAgent' in source) {
      parent = '未知';
    }
  }

  return parent;
}

export function nativeRow(data: RecordData, bArchived: boolean) {

  const git = object(data.gitInfo ?? data.git);
  const origin = string(data.originator);
  const row = blankSession(string(data.id ?? data.thread_id));
  row.title = string(data.name) || string(data.title) || string(data.thread_name);
  row.cwd = string(data.cwd);
  row.origin = origin;
  row.source = sourceName(origin, data.source);
  row.model = string(data.model);
  row.branch = string(git.branch ?? data.git_branch);
  row.repo = string(git.originUrl ?? git.repository_url ?? data.git_origin_url)
    .replace(/(https?:\/\/)[^/]*@/i, '$1').split(/[?#]/)[0];
  row.worktree = string(data.worktree ?? data.worktree_path ?? git.worktree);
  row.parent = parentId(data);
  row.created = timestamp(data.createdAt ?? data.created_at_ms ?? data.created_at ?? data.timestamp);
  row.updated = timestamp(data.updatedAt ?? data.updated_at_ms ?? data.updated_at);
  row.bArchived = bArchived;
  return row;
}

function content(value: unknown): string {

  const parts: string[] = [];

  if (Array.isArray(value)) {
    for (const element of value) {
      const item = object(element);
      const body = string(item.text);

      if (body) {
        parts.push(body);
      } else if (item.type === 'input_image' || item.type === 'image') {
        const image = string(item.image_url ?? item.url);

        if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(image)) {
          parts.push('![图片](' + image + ')');
        } else {
          parts.push('[图片]');
        }
      }
    }
  } else if (typeof value === 'string') {
    parts.push(value);
  } else if (value !== undefined) {
    parts.push(JSON.stringify(value));
  }

  return parts.join('\n');
}

function isInjectedContext(text: string) {

  return /^(?:# AGENTS\.md instructions for |<(environment_context|permissions|skills_instructions|developer_instructions|app-context|INSTRUCTIONS|turn_aborted)[ >])/i.test(text.trimStart());
}

const eventRoles: Record<string, string> = {
  user_message: 'user', agent_message: 'assistant', exec_command_end: 'command',
  patch_apply_end: 'change', plan_update: 'plan', turn_diff: 'diff',
  collab_agent_spawn_end: 'agent', collab_agent_wait_end: 'agent', mcp_tool_call_end: 'tool',
};

const itemRoles: Record<string, string> = {
  UserMessage: 'user', AgentMessage: 'assistant', userMessage: 'user', agentMessage: 'assistant',
  Plan: 'plan', plan: 'plan', commandExecution: 'command', fileChange: 'change', collabAgentToolCall: 'agent',
  mcpToolCall: 'tool', functionCallOutput: 'tool', CommandExecution: 'command', FileChange: 'change',
};

function eventEntry(payload: RecordData) {

  const type = string(payload.type);
  let role = eventRoles[type] ?? '';
  let text = string(payload.message);

  if (type === 'item_completed') {
    const item = object(payload.item);
    role = itemRoles[string(item.type)] ?? '';
    text = content(item.content ?? item.text ?? item.output ?? item);
  } else if (role === 'command') {
    const command = Array.isArray(payload.command) ? payload.command.join(' ') : string(payload.command);
    text = command + '\n' + string(payload.aggregated_output ?? payload.stdout);
  } else if (role === 'diff') {
    text = string(payload.unified_diff ?? payload.diff);
  } else if (!text) {
    text = content(payload.result ?? payload.changes ?? payload.plan ?? payload);
  }

  return { role, text };
}

function responseEntry(payload: RecordData) {

  const type = string(payload.type);
  let role = '';
  let text = '';

  if (type === 'message') {
    if (['user', 'assistant'].includes(string(payload.role))) {
      role = string(payload.role);
      text = content(payload.content);
    }
  } else if (['function_call', 'custom_tool_call'].includes(type)) {
    const name = string(payload.name);
    role = 'tool';

    if (['shell', 'shell_command', 'exec_command'].includes(name)) {
      role = 'command';
    } else if (name === 'apply_patch') {
      role = 'diff';
    } else if (name === 'update_plan') {
      role = 'plan';
    } else if (name.includes('agent')) {
      role = 'agent';
    }

    text = name + '\n' + content(payload.arguments ?? payload.input);
  } else if (['function_call_output', 'custom_tool_call_output'].includes(type)) {
    role = 'tool';
    text = content(payload.output);
  }

  return { role, text };
}

export class RecordReader {
  public row: NativeSession;

  public errors = 0;

  public entries: Entry[] = [];

  public previous = { role: '', digest: '', channel: '' };

  private bHeaderRead: boolean;

  public constructor(row: NativeSession, bContinuation = false) {

    this.row = row;
    this.bHeaderRead = bContinuation;
  }

  public acceptItem(item: RecordData, time: number, seq: number) {

    const entry = eventEntry({ type: 'item_completed', item });
    this.add({ ...entry, seq, time }, 'App Server');
  }

  public accept(line: string, seq: number) {

    try {
      const record = object(JSON.parse(line));
      const payload = object(record.payload);
      const channel = string(record.type);
      const time = timestamp(record.timestamp);

      if (channel === 'session_meta') {
        /* 分支可能在自己的文件头后重放父会话，不能用重放的标识覆盖文件归属。 */
        if (!this.bHeaderRead) {
          const row = nativeRow(payload, this.row.bArchived);
          row.path = this.row.path;
          row.created = row.created || time;

          if (validId(row.id)) {
            this.row = row;
            this.bHeaderRead = true;
          } else {
            this.errors += 1;
          }
        }
      } else if (channel === 'turn_context') {
        this.row.model = string(payload.model) || this.row.model;
      } else if (channel === 'response_item' || channel === 'event_msg') {
        const item = channel === 'event_msg' ? eventEntry(payload) : responseEntry(payload);
        this.add({ ...item, seq, time }, channel);
      }
    } catch {
      this.errors += 1;
    }
  }

  private add(entry: Entry, channel: string) {

    let bInclude = typeof entry.role === 'string';

    if (bInclude) {
      bInclude = entry.role.length > 0;
    }

    if (bInclude) {
      bInclude = entry.text.trim().length > 0;
    }

    if (bInclude) {
      if (entry.role === 'user') {
        bInclude = !isInjectedContext(entry.text);
      }
    }

    if (bInclude) {
      if (entry.role === 'user' || entry.role === 'assistant') {
        bInclude = this.trackMessage(entry, channel);
      }
    }

    if (bInclude) {
      this.entries.push(entry);
    }
  }

  private trackMessage(entry: Entry, channel: string) {

    const digest = createHash('sha256').update(entry.text).digest('hex');
    let bDuplicate = false;

    if (this.previous.channel !== channel) {
      if (this.previous.role === entry.role) {
        bDuplicate = this.previous.digest === digest;
      }
    }

    if (bDuplicate) {
      this.previous = { role: '', digest: '', channel: '' };
    } else {
      this.previous = { role: entry.role, digest, channel };
    }

    return !bDuplicate;
  }
}
