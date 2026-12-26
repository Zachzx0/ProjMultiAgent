import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { logFiles, type LogFile } from '../../../packages/session-reader/files';
import { object, string, validId, type RecordData } from '../../../packages/session-reader/record';
import type { Hit, Lookup, Preview } from '../../../packages/chatmanager/records';
import { digest } from './context';

interface NativeFile {
  file: LogFile;

  id: string;

  stamp: string;
}

const pageSize = 80;
const maxLogBytes = 48 * 1024 * 1024;

function home() {

  return process.env.CHATMANAGER_CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex');
}

function sameProject(value: unknown, project: string) {

  const path = string(value);
  let bMatch = false;

  if (isAbsolute(path)) {
    if (!/^[\\/]{2}/.test(path)) {
      try {
        bMatch = realpathSync.native(path) === project;
      } catch {
        bMatch = false;
      }
    }
  }

  return bMatch;
}

function readLog(file: LogFile, bHeader: boolean) {

  const { path } = file;
  const info = lstatSync(path, { bigint: true });

  if (!info.isFile()) {
    throw new Error('原生记录已不可用。');
  }

  const fd = openSync(path, 'r');
  let text = '';

  try {
    const stat = fstatSync(fd, { bigint: true });

    if (stat.ino !== info.ino || stat.dev !== info.dev) {
      throw new Error('原生记录已被替换。');
    }

    const size = Number(stat.size);

    if (path.endsWith('.zst')) {
      if (size > maxLogBytes) {
        throw new Error('压缩历史文件过大。');
      }

      text = zstdDecompressSync(readFileSync(fd), { maxOutputLength: maxLogBytes }).toString('utf8');
    } else {
      let bytes = size;

      if (bHeader) {
        bytes = Math.min(size, 256 * 1024);
      }

      if (bytes > maxLogBytes) {
        throw new Error('原生记录超过当前单文件读取上限。');
      }

      const data = Buffer.alloc(bytes);
      const count = readSync(fd, data, 0, bytes, 0);
      text = data.toString('utf8', 0, count);
    }
  } finally {
    closeSync(fd);
  }

  return text;
}

function header(text: string, project: string) {

  const first = object(JSON.parse(text.split('\n', 1)[0]));

  if (first.type !== 'session_meta') {
    throw new Error('原生会话缺少来源。');
  }

  const meta = object(first.payload);
  const id = string(meta.id);

  if (!validId(id)) {
    throw new Error('原生会话编号无效。');
  }

  if (!sameProject(meta.cwd, project)) {
    throw new Error('原生会话不属于当前项目。');
  }

  return { id, stamp: string(meta.timestamp ?? first.timestamp) };
}

function isVisible(record: RecordData) {

  let bVisible = true;

  if (record.channel) {
    if (record.channel !== 'final') {
      bVisible = false;
    }
  }

  if (record.phase) {
    if (record.phase !== 'final_answer') {
      bVisible = false;
    }
  }

  if (record.hidden || record.is_hidden) {
    bVisible = false;
  }

  return bVisible;
}

function visibleParts(content: unknown[], type: string) {

  const parts: string[] = [];

  for (const part of content) {
    const item = object(part);

    if (item.type === type) {
      if (isVisible(item)) {
        parts.push(string(item.text));
      }
    }
  }

  return parts.join('\n').trim();
}

function visibleText(record: RecordData, payload: RecordData) {

  let text = '';
  const role = string(payload.role);

  let bVisible = isVisible(record) && isVisible(payload);

  if (payload.type !== 'message') {
    bVisible = false;
  }

  if (!['user', 'assistant'].includes(role)) {
    bVisible = false;
  }

  if (bVisible) {
    if (Array.isArray(payload.content)) {
      const type = role === 'user' ? 'input_text' : 'output_text';
      text = visibleParts(payload.content, type);
    }
  }

  if (/^(# AGENTS\.md instructions for |<[\w-]+[ >]|# Files mentioned by the user:)/i.test(text)) {
    text = '';
  }

  return text;
}

function visibleMessages(source: NativeFile, project: string) {

  const log = readLog(source.file, false);
  const first = header(log, project);
  const hits: Hit[] = [];

  if (first.id !== source.id || first.stamp !== source.stamp) {
    throw new Error('原生会话身份变化。');
  }

  for (const [line, raw] of log.split('\n').entries()) {
    if (!raw.trim()) {
      continue;
    }

    const item = object(JSON.parse(raw));
    const payload = object(item.payload);

    if (item.type === 'session_meta') {
      if (line > 0) {
        throw new Error('原生会话来源不唯一。');
      }
    } else if (item.type === 'turn_context') {
      if (payload.cwd) {
        if (!sameProject(payload.cwd, project)) {
          throw new Error('原生会话涉及不同项目。');
        }
      }
    } else if (item.type === 'response_item') {
      const text = visibleText(item, payload);

      if (text) {
        const title = payload.role === 'user' ? '用户' : '助手';
        hits.push({ id: String(line + 1), session: first.id, title, text });
      }
    }
  }

  return hits;
}

export class SourcePicker {
  private readonly sources = new Map<string, NativeFile>();

  private readonly project: string;

  private files: LogFile[] = [];

  public constructor(project: string) {

    this.project = project;
  }

  public list(offset: number): Lookup {

    if (!offset) {
      this.files = logFiles(home());
      this.sources.clear();
    }

    const hits: Hit[] = [];
    const end = Math.min(this.files.length, offset + pageSize);

    for (const file of this.files.slice(offset, end)) {
      try {
        const meta = header(readLog(file, true), this.project);
        const id = randomUUID();
        this.sources.set(id, { file, ...meta });
        hits.push({ id, session: meta.id, title: meta.stamp, text: meta.id });
      } catch {
        // 来源无法核实的记录不进入选择列表。
      }
    }

    const next = end < this.files.length ? end : 0;
    return { hits, next };
  }

  public transcript(token: string, offset: number): Lookup {

    const rows = this.messages(token);
    const end = Math.min(offset + 20, rows.length);
    const next = end < rows.length ? end : 0;
    return { hits: rows.slice(offset, end), next };
  }

  public excerpt(key: string, line: string, value: string): Preview {

    const text = value.trim();
    let title = '';

    if (text) {
      for (const item of this.messages(key)) {
        if (item.id === line) {
          if (item.text.includes(text)) {
            title = 'Codex · ' + item.session + ' · 第 ' + line + ' 行';
          }

          break;
        }
      }
    }

    if (!title) {
      throw new Error('选文或来源已变化，请重新预览。');
    }

    return { title, text, names: [], token: digest([key, line, text, title]) };
  }

  private messages(token: string) {

    const source = this.sources.get(token);

    if (!source) {
      throw new Error('请先从当前项目选择原生会话。');
    }

    let rows: Hit[];

    try {
      rows = visibleMessages(source, this.project);
    } catch {
      throw new Error('原生会话无法核实、已变化或超过 48 MB，请重新选择。');
    }

    return rows;
  }
}
