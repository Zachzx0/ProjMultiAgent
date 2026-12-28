import {
  closeSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync,
  readFileSync, realpathSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';
import { configuredDirectory } from '../../../packages/chatmanager/endpoint';
import type { Diff, FileVersion, Job, Evidence } from '../../../packages/chatmanager/work';
import { digest } from './context';

const entry = z.strictObject({
  path: z.string().min(1).max(1024), operation: z.enum(['write', 'delete']), content: z.string().max(100000),
});
const proposal = z.strictObject({
  summary: z.string().trim().min(1).max(4000),
  files: z.array(entry).max(24),
  request: z.array(z.string().min(1).max(1024)).max(24).default([]),
});

export type Candidate = z.output<typeof proposal>;

// 浏览、模型查询和计划文件使用同一个保护清单。
const excluded = /^(?:\.git|\.hg|\.svn|\.codex|\.agents?|\.agent-cli|\.gemini|\.ssh|\.aws|\.vscode|\.sandbox|\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.pypirc|node_modules|__pycache__|\.venv|\.idea|\.vs|\.cache)$/iu;
const privateName = /^(?:id_(?:rsa|ed25519|dsa|ecdsa)(?:\..*)?|credentials(?:\..*)?|secrets?(?:\..*)?|.*\.(?:key|pem|pfx|p12|sqlite|sqlite3|db)(?:-.*)?)$/iu;

export function visiblePath(path: string) {

  let bVisible = true;

  for (const part of path.split('/')) {
    if (excluded.test(part) || privateName.test(part)) {
      bVisible = false;
      break;
    }
  }

  return bVisible;
}

export function proposalOf(text: string) {

  const clean = text.trim().replace(/^\x60\x60\x60(?:json)?\s*/iu, '').replace(/\x60\x60\x60$/u, '');
  let response: Candidate;

  try {
    response = proposal.parse(JSON.parse(clean));
  } catch {
    throw new Error('工具没有返回完整的候选文件。未写入，请检查结果后重做。');
  }

  return response;
}

export function pathKey(path: string) {

  const normalized = resolve(path).replaceAll('\\', '/');
  let key = normalized;

  if (process.platform === 'win32') {
    key = normalized.toLowerCase();
  }

  return key;
}

export function overlaps(left: string, right: string) {

  return (    left === right
          ||  left.startsWith(right + '/')
          ||  right.startsWith(left + '/'));
}

function invalidPart(part: string) {

  return (    !part
          ||  /^[.]{1,2}$/u.test(part)
          ||  /[. ]$/u.test(part)
          ||  /[<>:"|?*\x00-\x1f]/u.test(part));
}

function cleanPath(raw: string) {

  const path = raw.trim().replaceAll('\\', '/').replace(/\/$/u, '');

  if (    !path
      ||  isAbsolute(path)
      ||  /^[\\/]/u.test(path)) {
    throw new Error('请填写项目内的相对路径。');
  }

  for (const part of path.split('/')) {
    if (invalidPart(part)) {
      throw new Error('范围包含不安全的路径或通配符。');
    }

    if (!visiblePath(part)) {
      throw new Error('该目录或文件受保护，请调整范围。');
    }

    if (/^(?:con|nul|prn|aux|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part)) {
      throw new Error('范围包含保留的设备名。');
    }
  }

  return path;
}

export function checkWorkspaceData(path: string, location: string) {

  const directory = pathKey(realpathSync.native(location));
  const key = pathKey(path);

  if (key === directory || key.startsWith(directory + '/')) {
    throw new Error('不能把 ChatManager 本机数据用作工程或任务文件。');
  }
}

function checkTarget(path: string) {

  checkWorkspaceData(path, configuredDirectory());

  for (const part of pathKey(path).split('/')) {
    if (/^(?:\.git|\.svn|\.hg|\.codex|\.gemini|\.agents|\.ssh|\.aws|\.vscode)$/iu.test(part)) {
      throw new Error('工程或文件位于受保护的目录。');
    }
  }
}

export function fileList(text: string) {

  const paths = new Set<string>();

  for (const part of text.split(/[\r\n,，、;；]+|\s+(?:->|→)\s+/u)) {
    if (part.trim()) {
      paths.add(cleanPath(part));
    }
  }

  if (paths.size === 0 || paths.size > 32) {
    throw new Error('请为任务明确列出 1 至 32 个相对文件或目录，每行一个。');
  }

  return [...paths];
}

export function checkPath(root: string, path: string) {

  if (!root) {
    throw new Error('独立项目未绑定目录，不能操作工程文件。');
  }

  const verified = cleanPath(path);

  if (path !== verified) {
    throw new Error('候选文件名与授权格式不一致。');
  }

  let current = root;
  const parts = path.split('/');

  for (const part of parts) {
    current = resolve(current, part);
    const status = lstatSync(current, { throwIfNoEntry: false });

    if (status) {
      if (status.isSymbolicLink()) {
        throw new Error('不能通过符号链接或目录联接写入，请使用实际文件。');
      }

      const real = realpathSync.native(current);

      if (pathKey(real) !== pathKey(current)) {
        throw new Error('路径别名无法核实，请使用真实相对路径。');
      }

      if (status.isFile()) {
        if (status.nlink > 1) {
          throw new Error('有多个硬链接的文件无法单独保护。');
        }
      } else if (!status.isDirectory()) {
        throw new Error('只支持常规文件。');
      }
    }
  }

  const prefix = pathKey(root + sep).replace(/\/$/u, '') + '/';

  if (!pathKey(current).startsWith(prefix)) {
    throw new Error('文件超出当前工程。');
  }

  checkTarget(current);
  return current;
}

function existingParent(full: string) {

  let parent = dirname(full);
  let status = statSync(parent, { throwIfNoEntry: false, bigint: true });

  while (!status) {
    const next = dirname(parent);

    if (next === parent) {
      throw new Error('无法确定新文件的父目录。');
    }

    parent = next;
    status = statSync(parent, { throwIfNoEntry: false, bigint: true });
  }

  if (!status.isDirectory()) {
    throw new Error('父路径不是目录，请重新核对范围。');
  }

  return { path: parent, identity: [status.dev, status.ino].join('-') };
}

function version(path: string, full: string): FileVersion {

  const result: FileVersion = { path, key: pathKey(full), bPresent: false, identity: '', digest: '' };
  const stats = statSync(full, { throwIfNoEntry: false, bigint: true });

  if (stats) {
    result.bPresent = true;
    result.identity = [stats.dev, stats.ino].join('-');

    if (stats.isDirectory()) {
      result.digest = 'directory';
    } else {
      if (stats.size > 100000n) {
        throw new Error('当前版本仅支持不超过 100 KB 的单个文本文件。');
      }

      result.digest = digest(readText(readFileSync(full)));
    }
  } else {
    result.parent = existingParent(full);
  }

  return result;
}

function readText(data: Buffer) {

  const text = data.toString('utf8');

  if (text.includes('\0') || !data.equals(Buffer.from(text))) {
    throw new Error('仅支持 UTF-8 文本文件。');
  }

  return text;
}

export function versions(root: string, paths: string[]) {

  const found: FileVersion[] = [];
  const keys = new Set<string>();

  for (const path of paths) {
    const entry = version(path, checkPath(root, path));

    if (keys.has(entry.key)) {
      throw new Error('同一文件在范围内出现了多次。');
    }

    keys.add(entry.key);
    found.push(entry);
  }

  return found;
}

export function fileContents(root: string, files: FileVersion[]) {

  const contents: Record<string, string> = Object.create(null);
  let bytes = 0;

  for (const file of files) {
    if (file.digest !== 'directory') {
      let text = '';

      if (file.bPresent) {
        text = readText(readFileSync(checkPath(root, file.path)));

        if (digest(text) !== file.digest) {
          throw new Error('文件已发生变化，请核对后更新基线。');
        }
      }

      contents[file.path] = text;
      bytes += Buffer.byteLength(text);
    }
  }

  if (bytes > 180000) {
    throw new Error('本轮输入超过 180 KB，请拆分任务。');
  }

  return contents;
}

export function requireFresh(root: string, scope: string[], files: FileVersion[]) {

  const current = versions(root, scope);

  // 允许同轮或并行任务新建中间目录，原先存在的目录必须保持身份不变。
  for (const [index, file] of files.entries()) {
    if (file.parent) {
      const parent = statSync(file.parent.path, { throwIfNoEntry: false, bigint: true });

      if (!parent || [parent.dev, parent.ino].join('-') !== file.parent.identity) {
        throw new Error('新文件的父目录已被替换，请重新核对。');
      }

      if (current[index]) {
        current[index].parent = file.parent;
      }
    }
  }

  if (digest(current) !== digest(files)) {
    throw new Error('磁盘文件与当前记录不一致，请重新核对差异。');
  }
}

function samePath(path: string, file: FileVersion) {

  return file.path === path;
}

function targetOf(files: FileVersion[], path: string) {

  const before = files.find(samePath.bind(null, path));

  if (!before) {
    throw new Error('文件超出已授权范围。');
  }

  if (before.digest === 'directory') {
    throw new Error('不能以整个目录为写入目标，请指定文件。');
  }

  return before;
}

export function scopeRequest(root: string, job: Job, candidate: Candidate) {

  const requested = new Set<string>(candidate.request);
  const seen = new Set<string>();

  for (const file of candidate.files) {
    const key = pathKey(checkPath(root, file.path));

    for (const target of seen) {
      if (overlaps(key, target)) {
        throw new Error('候选文件重复，或同一路径同时用作文件和目录。');
      }
    }

    seen.add(key);

    if (!job.scope.includes(file.path)) {
      requested.add(file.path);
    }
  }

  const result: string[] = [];

  for (const path of requested) {
    checkPath(root, path);

    if (!job.scope.includes(path)) {
      result.push(path);
    }
  }

  return result;
}

function checkCandidateText(text: string) {

  if (    Buffer.byteLength(text) > 100000
      ||  text.includes('\0')
      ||  Buffer.from(text).toString('utf8') !== text) {
    throw new Error('候选结果不是受支持的 UTF-8 文本文件，或单个文件超过 100 KB。');
  }
}

function checkOutputSize(contents: Record<string, string>, files: Diff[]) {

  let size = 0;

  for (const text of Object.values(contents)) {
    size += Buffer.byteLength(text);
  }

  for (const file of files) {
    size += Buffer.byteLength(file.after) - Buffer.byteLength(file.before);
  }

  if (size > 180000) {
    throw new Error('写入后的文本总量将超过 180 KB，请拆分任务后重做。');
  }
}

export function evidenceFor(root: string, job: Job, id: string, candidate: Candidate): Evidence {

  const contents = fileContents(root, job.baseline);
  const files: Diff[] = [];

  for (const file of candidate.files) {
    const before = targetOf(job.baseline, file.path);
    let to = 'write';
    let after = file.content;

    if (file.operation === 'delete') {
      if (!before.bPresent) {
        throw new Error('待删除文件不存在。');
      }

      if (file.content !== '') {
        throw new Error('删除候选与原文件不匹配。');
      }

      to = 'delete';
      after = '';
    } else {
      checkCandidateText(after);

      if (digest(after) === before.digest) {
        continue;
      }
    }

    const from = before.bPresent ? 'existing' : 'new';
    files.push({ path: file.path, from, to, before: contents[file.path], after });
  }

  if (!files.length) {
    throw new Error('没有有效文件变更。请核对目标和工具回复后重做。');
  }

  checkOutputSize(contents, files);
  return { id, files, check: '未执行工程测试 · 待人工核验' };
}

function updateExisting(path: string, original: FileVersion, diff: Diff) {

  const fd = openSync(path, 'r+');

  try {
    const stat = fstatSync(fd, { bigint: true });

    if ([stat.dev, stat.ino].join('-') !== original.identity || stat.nlink !== 1n) {
      throw new Error('文件身份已变化，已停止写入。');
    }

    if (readText(readFileSync(fd)) !== diff.before) {
      throw new Error('已有外部改动，已停止写入。');
    }

    if (diff.to === 'write') {
      const buffer = Buffer.from(diff.after);

      if (writeSync(fd, buffer, 0, buffer.length, 0) !== buffer.length) {
        throw new Error('文件未完整写入，请核对工作区与原始差异。');
      }

      ftruncateSync(fd, buffer.length);
      fsyncSync(fd);
    }
  } finally {
    closeSync(fd);
  }

  if (diff.to === 'delete') {
    unlinkSync(path);
  }
}

export function applyFiles(root: string, job: Job, evidence: Evidence) {

  requireFresh(root, job.scope, job.baseline);
  // 重命名涉及两处路径。先落盘目标，再移除来源，以便中断时仍能恢复。
  const changesInOrder = [...evidence.files].sort(writeFirst);

  for (const diff of changesInOrder) {
    const original = targetOf(job.baseline, diff.path);
    const path = checkPath(root, diff.path);
    requireFresh(root, [diff.path], [original]);

    if (original.bPresent) {
      updateExisting(path, original, diff);
    } else {
      mkdirSync(dirname(path), { recursive: true });
      checkPath(root, diff.path);
      writeFileSync(path, diff.after, { flag: 'wx', encoding: 'utf8', flush: true });
    }
  }

  const changes = versions(root, job.scope);

  for (const diff of evidence.files) {
    const changed = targetOf(changes, diff.path);
    let expected = '';

    if (diff.to === 'write') {
      expected = digest(diff.after);
    }

    if (changed.digest !== expected) {
      throw new Error('写入后文件与候选差异不一致，请核对现场。');
    }
  }

  return changes;
}

function writeFirst(left: Diff, right: Diff) {

  return Number(left.to === 'delete') - Number(right.to === 'delete');
}
