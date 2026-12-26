import { closeSync, fstatSync, lstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { setImmediate as yieldTime } from 'node:timers/promises';
import type { Inspection, ProjectResult, SourceMatch } from '../../../packages/chatmanager/project';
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

function readLines(root: string, query: Inspection): ProjectResult {

  const lines = sourceText(root, query.path).split(/\r?\n/u);

  if (lines.length > 1) {
    if (lines.at(-1) === '') {
      lines.pop();
    }
  }

  if (query.line > lines.length) {
    throw new Error('起始行超出文件范围，当前共 ' + lines.length + ' 行。');
  }

  // 给模型的 12000 字符上限预留续读提示，只在单行本身过长时截断。
  const rows = [redact(query.path) + ' · 共 ' + lines.length + ' 行'];
  let available = 11900 - rows[0].length;
  let line = query.line;
  const end = Math.min(line + 179, lines.length);

  while (line <= end) {
    const row = line + '  ' + redact(lines[line - 1]);

    if (row.length + 1 > available) {
      if (line === query.line) {
        rows.push(row.slice(0, available - 1) + '… 本行已截断。');
        line += 1;
      }

      break;
    }

    rows.push(row);
    available -= row.length + 1;
    line += 1;
  }

  const result: ProjectResult = { text: rows.join('\n') };

  if (line <= lines.length) {
    result.nextLine = line;
    result.text += '\n下一段从第 ' + line + ' 行开始。';
  }

  return result;
}

function matchingLines(content: string, path: string, needle: string, matches: SourceMatch[]) {

  const lines = content.split(/\r?\n/u);
  let bLimited = false;

  for (const [index, raw] of lines.entries()) {
    if (!raw.toLowerCase().includes(needle)) {
      continue;
    }

    // 在截取上下文前遮盖整行，避免长凭据的前缀落在片段范围之外。
    const line = redact(raw);
    const at = line.toLowerCase().indexOf(needle);

    if (at >= 0) {
      if (matches.length >= 60) {
        bLimited = true;
        break;
      }

      matches.push({ path, line: index + 1, excerpt: line.slice(Math.max(0, at - 80), at + 240) });
    }
  }

  return bLimited;
}

function searchResult(matches: SourceMatch[], bLimited: boolean): ProjectResult {

  const rows = [];

  for (const match of matches) {
    rows.push(redact(match.path) + ':' + match.line + '  ' + match.excerpt);
  }

  if (bLimited) {
    rows.push('… 已达本次查询上限，请缩小范围或调整关键词。');
  }

  return { text: bounded(rows.join('\n') || '未找到可显示的结果。'), matches, bLimited };
}

function searchable(name: string) {

  return !/^(?:intermediate|binaries|saved|deriveddatacache|coverage|\.next|dist|target)$/iu.test(name);
}

function searchFile(root: string, path: string, needle: string) {

  const matches: SourceMatch[] = [];
  const bLimited = matchingLines(sourceText(root, path), path, needle, matches);
  return searchResult(matches, bLimited);
}

function fileScope(root: string, path: string) {

  let bFile = false;

  if (path) {
    bFile = statSync(sourcePath(root, path)).isFile();
  }

  return bFile;
}

async function explore(root: string, query: Inspection, signal: AbortSignal) {

  const needle = query.text.toLowerCase();
  const rows: string[] = [];
  const matches: SourceMatch[] = [];
  const pending = [query.path.replace(/^\.\/?$/u, '').replace(/\/$/u, '')];
  const bListing = query.kind === 'list';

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
          bLimited = matchingLines(content, path, needle, matches);

          if (bLimited) {
            break;
          }
        }
      } catch {
        // 跳过不可读文件、二进制文件、别名和受保护路径，不将系统错误中的绝对路径发给模型。
      }
    }

    if (bLimited) {
      break;
    }
  }

  let result: ProjectResult;

  if (query.kind === 'search') {
    result = searchResult(matches, bLimited);
  } else {
    const choices = [...rows];

    if (bLimited) {
      rows.push('… 已达本次查询上限，请指定子目录继续。');
    }

    const text = bounded(rows.join('\n') || '未找到可显示的结果。');
    result = { text: redact(text), choices };
  }

  return result;
}

export async function inspectSource(root: string, query: Inspection, signal: AbortSignal): Promise<ProjectResult> {

  let result: ProjectResult;

  if (query.kind === 'search' || query.kind === 'find') {
    if (!query.text) {
      throw new Error('请输入要查找的文件名或代码片段。');
    }
  }

  if (query.kind === 'read') {
    result = readLines(root, query);
  } else if (query.kind === 'search') {
    const path = query.path.replace(/^\.\/?$/u, '').replace(/\/$/u, '');

    if (fileScope(root, path)) {
      result = searchFile(root, path, query.text.toLowerCase());
    } else {
      result = await explore(root, query, signal);
    }
  } else {
    result = await explore(root, query, signal);
  }

  return result;
}
