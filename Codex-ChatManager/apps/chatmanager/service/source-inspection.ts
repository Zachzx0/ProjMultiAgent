import { closeSync, fstatSync, lstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { setImmediate as yieldTime } from 'node:timers/promises';
import type { Inspection, ProjectResult } from '../../../packages/chatmanager/project';
import { checkPath, visiblePath } from './files';
import { redact } from './project-process';

const binary = /\.(?:uasset|umap|pak|exe|dll|pdb|obj|so|zip|tgz|gz|7z|bin|png|gif|jpeg|jpg|webp|woff2?|ttf|mov|mp[34]|wav|pdf|vsix)$/iu;

export function sourcePath(root: string, path: string) {

  if (!visiblePath(path)) {
    throw new Error('不能读取凭据、私有记录或受保护目录。');
  }

  return checkPath(root, path);
}

export function sourceFolder(root: string, path: string) {

  let folder = root;

  if (path && path !== '.') {
    folder = sourcePath(root, path.replace(/\/$/u, ''));

    if (!statSync(folder).isDirectory()) {
      throw new Error('请指定项目内的目录。');
    }
  }

  return folder;
}

export function sourceText(root: string, path: string) {

  const full = sourcePath(root, path);
  const before = lstatSync(full, { bigint: true });

  if (!before.isFile()) {
    throw new Error('请指定项目内的常规文本文件。');
  }

  const fd = openSync(full, 'r');
  let text = '';

  try {
    const current = fstatSync(fd, { bigint: true });

    if (    current.ino !== before.ino
        ||  current.dev !== before.dev
        ||  current.nlink !== 1n) {
      throw new Error('文件身份已变化，请重新读取。');
    }

    if (current.size > 4194304n) {
      throw new Error('单个源码文件最多支持 4 MB。');
    }

    const bytes = readFileSync(fd);
    text = bytes.toString('utf8');

    if (text.includes('\0') || !bytes.equals(Buffer.from(text))) {
      throw new Error('仅支持 UTF-8 文本。');
    }
  } finally {
    closeSync(fd);
  }

  return text;
}

export function bounded(text: string, limit = 16000) {

  let result = text;

  if (text.length > limit) {
    result = text.slice(0, limit) + '\n… 内容已截断，请缩小范围。';
  }

  return result;
}

function readLines(root: string, query: Inspection) {

  const lines = sourceText(root, query.path).split(/\r?\n/u);
  const rows = [query.path + ' · 共 ' + lines.length + ' 行'];
  const end = Math.min(query.line + 179, lines.length);

  for (let i = query.line; i <= end; i += 1) {
    rows.push(i + '  ' + lines[i - 1]);
  }

  if (end < lines.length) {
    rows.push('下一段从第 ' + (end + 1) + ' 行开始。');
  }

  return bounded(rows.join('\n'));
}

function matchingLines(content: string, path: string, needle: string, rows: string[]) {

  const lines = content.split(/\r?\n/u);

  for (const [index, line] of lines.entries()) {
    const at = line.toLowerCase().indexOf(needle);

    if (at >= 0) {
      rows.push(path + ':' + (index + 1) + '  ' + line.slice(Math.max(0, at - 80), at + 240));

      if (rows.length >= 60) {
        break;
      }
    }
  }
}

function searchable(name: string) {

  return !/^(?:intermediate|binaries|saved|deriveddatacache|coverage|\.next|dist|target)$/iu.test(name);
}

async function explore(root: string, query: Inspection, signal: AbortSignal) {

  const needle = query.text.toLowerCase();
  const rows: string[] = [];
  const pending = [query.path.replace(/^\.\/?$/u, '').replace(/\/$/u, '')];
  const bListing = query.kind === 'list';

  if (!bListing) {
    if (!needle) {
      throw new Error('请输入要查找的文件名或代码片段。');
    }
  }

  const deadline = Date.now() + 12000;
  const cap = bListing ? 240 : 60;
  let visited = 0;
  let bytes = 0;
  let bLimited = false;

  for (const folder of pending) {
    signal.throwIfAborted();
    const entries = await readdir(sourceFolder(root, folder), { withFileTypes: true });

    for (const entry of entries) {
      if (    Date.now() >= deadline
          ||  bytes > 96000000
          ||  visited >= 50000
          ||  rows.length >= cap) {
        bLimited = true;
        break;
      }

      visited += 1;

      if (visited % 40 === 0) {
        await yieldTime();
        signal.throwIfAborted();
      }

      if (!entry.isDirectory() && !entry.isFile()) {
        continue;
      }

      const path = folder ? folder + '/' + entry.name : entry.name;

      if (!visiblePath(path)) {
        continue;
      }

      try {
        if (bListing) {
          sourcePath(root, path);
          rows.push(entry.isDirectory() ? path + '/' : path);
        } else if (entry.isDirectory()) {
          if (searchable(entry.name)) {
            sourcePath(root, path);
            pending.push(path);
          }
        } else if (query.kind === 'find') {
          if (path.toLowerCase().includes(needle)) {
            sourcePath(root, path);
            rows.push(path);
          }
        } else if (!binary.test(basename(path))) {
          const content = sourceText(root, path);
          bytes += Buffer.byteLength(content);
          matchingLines(content, path, needle, rows);
        }
      } catch {
        // 跳过不可读文件、二进制文件、别名和受保护路径，不将系统错误中的绝对路径发给模型。
      }
    }

    if (bLimited) {
      break;
    }
  }

  const choices = [];

  if (bListing || query.kind === 'find') {
    choices.push(...rows);
  }

  if (bLimited) {
    rows.push('… 已达本次查询上限，请指定子目录继续。');
  }

  const text = bounded(rows.join('\n') || '未找到可显示的结果。');
  return { text: redact(text), choices };
}

export async function inspectSource(root: string, query: Inspection, signal: AbortSignal): Promise<ProjectResult> {

  let result: ProjectResult;

  if (query.kind === 'read') {
    result = { text: redact(readLines(root, query)) };
  } else {
    result = await explore(root, query, signal);
  }

  return result;
}
