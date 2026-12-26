import type { Inspection, ProjectResult } from '../../../packages/chatmanager/project';
import { localEnvironment, program, redact, runLocal } from './project-process';
import { bounded, sourcePath } from './source-inspection';
import { visiblePath } from './files';

export interface GitChange {
  code: string;

  path: string;
}

function gitMessage(error: string) {

  let text = bounded(redact(error.trim()), 1800);

  if (/not a git repository/iu.test(text)) {
    text = '当前项目不在 Git 仓库中。仍可浏览和搜索源码。';
  }

  return text || 'Git 未能完成请求，请检查本地配置。';
}

export async function git(root: string, args: string[], signal: AbortSignal, bWrite = false) {

  const binary = program(root, 'git');
  const env = localEnvironment();
  env.GIT_NO_LAZY_FETCH = '1';
  env.LC_ALL = 'C';
  const flags = ['--no-pager', '--literal-pathspecs', '-c', 'color.ui=false', '-c', 'core.quotepath=false'];

  if (!bWrite) {
    flags.push('--no-optional-locks', '-c', 'core.fsmonitor=false');
  }

  // 本地查询和提交不会授权远端传输。仅明确确认的推送可使用指定传输。
  env.GIT_ALLOW_PROTOCOL = args[0] === 'push' ? 'file:https:ssh' : '';
  const timeout = bWrite ? 120000 : 18000;
  const result = await runLocal({
    binary, cwd: root, args: [...flags, ...args], env, timeout, maxBytes: 2000000,
  }, signal);

  if (result.code !== 0) {
    throw new Error(gitMessage(result.error || result.out));
  }

  return result.out;
}

function branchLabel(line: string) {

  return line.replace(/^## /u, '').trim();
}

export async function changes(root: string, scope: string, signal: AbortSignal) {

  const prefix = (await git(root, ['rev-parse', '--show-prefix'], signal)).trimEnd();
  const args = ['status', '--porcelain=v1', '-z', '--branch', '--no-renames', '--untracked-files=all',
    '--ignore-submodules=all', '--', scope];
  const raw = await git(root, args, signal);
  const parts = raw.split('\0');
  const branch = branchLabel(parts.shift() ?? '');
  const rows: GitChange[] = [];

  for (const line of parts) {
    const name = line.slice(3);

    if (!line || !name.startsWith(prefix)) {
      continue;
    }

    const path = name.slice(prefix.length);

    if (visiblePath(path)) {
      if (!/[\x00-\x1f\\]/u.test(path)) {
        rows.push({ code: line.slice(0, 2), path });
      }
    }
  }

  return { branch, rows, prefix };
}

function lines(text: string) {

  return text.split(/\r?\n/u).filter(Boolean);
}

export async function remoteNames(root: string, signal: AbortSignal) {

  return lines(await git(root, ['remote'], signal));
}

function remoteLabel(address: string) {

  let label = '本机目录或自定义地址';

  if (/^(?:https?|ssh|git):\/\//iu.test(address)) {
    if (URL.canParse(address)) {
      const url = new URL(address);
      label = url.protocol + '//' + url.host + url.pathname;
    }
  } else if (/^(?:[\w.-]+@)?[\w.-]{2,}:(?![:/\\])[^\s]+$/u.test(address)) {
    label = address.split(/[?#]/u, 1)[0];
  }

  return label;
}

async function remotes(root: string, signal: AbortSignal) {

  const choices = await remoteNames(root, signal);
  const rows = [];

  for (const line of lines(await git(root, ['remote', '--verbose'], signal))) {
    const match = /^([^\s]+)\s+(.+)\s+\((fetch|push)\)$/u.exec(line);

    if (match) {
      const [, name, address, operation] = match;
      const purpose = operation === 'push' ? '推送' : '获取';
      rows.push(name + ' · ' + purpose + ' · ' + remoteLabel(address));
    }
  }

  return { text: rows.join('\n') || choices.join('\n') || '尚未配置远端。', choices };
}

async function status(root: string, path: string, signal: AbortSignal) {

  const { branch, rows } = await changes(root, path, signal);
  const result = ['当前分支 · ' + branch];
  const choices = [];

  for (const row of rows.slice(0, 300)) {
    result.push(row.code + '  ' + row.path);
    choices.push(row.path);
  }

  if (!rows.length) {
    result.push('当前范围没有可显示的改动。');
  } else if (rows.length > choices.length) {
    result.push('共 ' + rows.length + ' 项，只列出前 300 项。可指定子目录缩小范围。');
  }

  return { text: result.join('\n'), choices };
}

export function diffFlags() {

  return ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=all', '--relative'];
}

async function diff(root: string, path: string, bStaged: boolean, signal: AbortSignal) {

  const args = diffFlags();

  if (bStaged) {
    args.push('--cached');
  }

  // 先按变更清单筛掉受保护文件。禁止把整个工作区的原始补丁直接送给模型。
  const { rows } = await changes(root, path, signal);
  const names = [];

  for (const row of rows) {
    const mark = bStaged ? row.code[0] : row.code[1];

    if (mark !== ' ' && mark !== '?') {
      try {
        sourcePath(root, row.path);
        names.push(row.path);
      } catch {
        continue;
      }
    }
  }

  let text = '没有可显示的差异。新增且未跟踪的文件请通过读取文件查看。';

  if (names.length) {
    const raw = await git(root, [...args, '--', ...names.slice(0, 24)], signal);
    text = raw || text;

    if (names.length > 24) {
      text = '仅显示前 24 个文件，请指定路径查看其余文件。\n' + text;
    }
  }

  return { text };
}

export async function inspectGit(root: string, query: Inspection, signal: AbortSignal): Promise<ProjectResult> {

  const path = query.path || '.';

  if (path !== '.') {
    sourcePath(root, path);
  }

  let result: ProjectResult;

  if (query.kind === 'status') {
    result = await status(root, path, signal);
  } else if (query.kind === 'diff' || query.kind === 'staged') {
    result = await diff(root, path, query.kind === 'staged', signal);
  } else if (query.kind === 'log') {
    const args = ['log', '-25', '--no-show-signature', '--format=%h %cs %s', '--', path];
    result = { text: await git(root, args, signal) };
  } else if (query.kind === 'branches') {
    const args = ['branch', '--list', '--all', '--format=%(HEAD) %(refname:short) %(objectname:short) %(upstream:short)'];
    result = { text: await git(root, args, signal) };
  } else if (query.kind === 'remotes') {
    result = await remotes(root, signal);
  } else {
    throw new Error('不支持此 Git 查询。');
  }

  result.text = bounded(redact(result.text)) || '没有匹配的 Git 记录。';
  return result;
}
