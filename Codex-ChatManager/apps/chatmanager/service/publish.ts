import { isAbsolute } from 'node:path';
import type { ProjectIntent } from '../../../packages/chatmanager/project';
import type { FileVersion } from '../../../packages/chatmanager/work';
import { digest } from './context';
import { diffFlags, git, remoteNames } from './project-git';
import { redact } from './project-process';
import { sourcePath, sourceText } from './source-inspection';
import { requireFresh, versions } from './files';

export interface Publication {
  label: string;

  text: string;

  fingerprint: string;

  additions: string[];

  files: FileVersion[];

  head: string;

  branch: string;

  destination: string;
}

function validBranch(branch: string) {

  if (!branch || branch.startsWith('-')) {
    throw new Error('请填写目标分支名。');
  }

  if (/[\s\x00-\x1f~^:?*[\]\\]/u.test(branch) || branch.startsWith('refs/')) {
    throw new Error('请输入分支短名称，例如 main。');
  }
}

async function headInfo(root: string, signal: AbortSignal) {

  const branch = (await git(root, ['symbolic-ref', '--short', 'HEAD'], signal)).trim();
  validBranch(branch);
  const args = ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/' + branch];
  const refs = await git(root, args, signal);
  let head = '';

  for (const line of refs.split('\n')) {
    const [ref, id] = line.split(' ');

    if (ref === 'refs/heads/' + branch) {
      head = id.trim();
    }
  }

  return { branch, head };
}

function commitFiles(root: string, intent: ProjectIntent) {

  if (!intent.message) {
    throw new Error('请填写本次提交说明。');
  }

  if (!intent.files.length) {
    throw new Error('请勾选本次要提交的文件。');
  }

  for (const path of intent.files) {
    sourcePath(root, path);
  }

  const files = versions(root, intent.files);

  for (const file of files) {
    if (file.digest === 'directory') {
      throw new Error('提交只能选择具体文件。');
    }
  }

  return files;
}

async function selection(root: string, paths: string[], signal: AbortSignal) {

  const prefix = (await git(root, ['rev-parse', '--show-prefix'], signal)).trimEnd();
  const args = ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all',
    '--ignore-submodules=all', '--', ...paths];
  const entries = (await git(root, args, signal)).split('\0').filter(Boolean);
  const additions = [];
  const remaining = new Set(paths);

  for (const line of entries) {
    const code = line.slice(0, 2);
    const path = line.slice(3 + prefix.length);

    if (!remaining.delete(path)) {
      throw new Error('文件选择与仓库记录不一致，请刷新状态。');
    }

    if (code === '??') {
      additions.push(path);
    } else if (![' M', 'M ', ' D', 'D ', 'A ', ' A'].includes(code)) {
      throw new Error('请先处理冲突、部分暂存或文件类型变更，再提交 ' + path);
    }
  }

  if (remaining.size) {
    throw new Error('所选文件已无改动、被忽略或属于子仓库，请刷新状态。');
  }

  return { additions, entries };
}

async function selectedChanges(root: string, paths: string[], head: string, additions: string[], signal: AbortSignal) {

  // 首次提交没有基准版本。暂存区可能只登记了文件名，此时要展示实际会提交的工作区文本。
  let newFiles = paths;
  const sections: string[] = [];

  if (head) {
    newFiles = additions;
    const args = [...diffFlags(), head, '--', ...paths];
    sections.push(await git(root, args, signal));
  }

  for (const path of newFiles) {
    sections.push('新增 ' + path + '\n' + sourceText(root, path));
  }

  return sections.join('\n');
}

async function commitPreview(root: string, intent: ProjectIntent, signal: AbortSignal) {

  const files = commitFiles(root, intent);
  const { branch, head } = await headInfo(root, signal);
  const { additions, entries } = await selection(root, intent.files, signal);
  const diff = await selectedChanges(root, intent.files, head, additions, signal);

  const label = '提交到 ' + branch + ' · ' + files.length + ' 个文件';
  const body = [label, '当前版本 ' + (head || '首次提交'), '提交说明\n' + intent.message,
    '仅提交以下文件的完整工作区版本，其他暂存内容保留。', ...intent.files, diff];
  const text = body.join('\n');

  if (text.length > 180000) {
    throw new Error('差异较大，请拆分本次提交。');
  }

  requireFresh(root, intent.files, files);
  const fingerprint = digest([intent, files, entries, text]);
  return { label, text, fingerprint, additions, files, head, branch, destination: '' };
}

function validateDestination(url: string) {

  if (!url || /[\x00-\x1f?#]/u.test(url)) {
    throw new Error('推送地址不明确或包含额外参数，请核对远端设置。');
  }

  if (!isAbsolute(url)) {
    const bSupported =     /^https:\/\/[^/@\s]+\/[^@\s]+$/iu.test(url)
                       ||  /^ssh:\/\/(?:[\w.-]+@)?[\w.-]+(?::\d+)?\/.+$/iu.test(url)
                       ||  /^(?:[\w.-]+@)?[\w.-]+:(?![:]|\/\/)[^\s]+$/u.test(url)
                       ||  /^file:\/\/\/[^@]+$/iu.test(url);

    if (!bSupported) {
      throw new Error('只支持单一的本地、HTTPS 或 SSH Git 地址，请移除内嵌凭据和自定义传输。');
    }
  }
}

async function pushPreview(root: string, intent: ProjectIntent, signal: AbortSignal) {

  const { remote, branch } = intent;
  validBranch(branch);
  await git(root, ['check-ref-format', 'refs/heads/' + branch], signal);

  if (!/^[a-z0-9_][a-z0-9_.-]*$/iu.test(remote)) {
    throw new Error('请选择已配置的远端名称。');
  }

  if (!(await remoteNames(root, signal)).includes(remote)) {
    throw new Error('此仓库中不存在所选远端。');
  }

  const destination = (await git(root, ['remote', 'get-url', '--push', '--all', remote], signal)).trimEnd();
  validateDestination(destination);
  const source = await headInfo(root, signal);

  if (!source.head) {
    throw new Error('当前分支还没有提交。');
  }

  const config = ['config', '--type=bool', '--default=false', '--get', 'remote.' + remote + '.mirror'];
  const mirror = await git(root, config, signal);

  if (mirror.trim() !== 'false') {
    throw new Error('不支持配置了镜像推送的远端。');
  }

  const target = 'refs/remotes/' + remote + '/' + branch;
  const refs = (await git(root, ['for-each-ref', '--format=%(refname) %(objectname)', target], signal)).split('\n');
  let tracking = '';

  for (const ref of refs) {
    if (ref.startsWith(target + ' ')) {
      tracking = ref.slice(target.length + 1).trim();
    }
  }

  const range = tracking ? tracking + '..' + source.head : source.head;
  const log = await git(root, ['log', '-30', '--no-show-signature', '--format=%h %s', range, '--'], signal);
  const label = '推送 ' + source.branch + ' → ' + remote + '/' + branch;
  const text = [
    label, '目标地址 ' + destination, '推送版本 ' + source.head, '目标分支 refs/heads/' + branch,
    '会推送整个仓库该版本可达的提交，包括项目目录外的改动。不会提交工作区文件，也不会强制推送。',
    tracking ? '按本机远端记录估算，最多列出 30 项' : '本机尚无对应的远端记录，列出最近 30 项',
    redact(log) || '本机记录显示当前没有新增提交。',
  ].join('\n');
  const fingerprint = digest([intent, text, tracking]);
  return { label, text, fingerprint, additions: [], files: [], head: source.head, branch: source.branch, destination };
}

export async function previewPublication(root: string, intent: ProjectIntent, signal: AbortSignal): Promise<Publication> {

  let preview: Publication;

  if (intent.action === 'commit') {
    preview = await commitPreview(root, intent, signal);
  } else if (intent.action === 'push') {
    preview = await pushPreview(root, intent, signal);
  } else {
    throw new Error('请选择提交或推送。');
  }

  return preview;
}

export async function publish(root: string, intent: ProjectIntent, plan: Publication, signal: AbortSignal) {

  let output = '';
  const current = await headInfo(root, signal);

  if (current.head !== plan.head || current.branch !== plan.branch) {
    throw new Error('分支或提交已变化，未执行。请重新预览。');
  }

  if (intent.action === 'commit') {
    requireFresh(root, intent.files, plan.files);

    if (plan.additions.length) {
      await git(root, ['add', '--intent-to-add', '--', ...plan.additions], signal, true);
      requireFresh(root, intent.files, plan.files);
    }

    // --only 保留用户另外暂存的文件。仅在单独确认后为新文件登记意向。
    const args = ['commit', '--only', '-m', intent.message, '--', ...intent.files];
    output = await git(root, args, signal, true);
  } else if (intent.action === 'push') {
    const destination = await git(root, ['remote', 'get-url', '--push', '--all', intent.remote], signal);

    if (destination.trimEnd() !== plan.destination) {
      throw new Error('目标地址已变化，未推送。请重新预览。');
    }

    const ref = plan.head + ':refs/heads/' + intent.branch;
    const args = ['push', '--porcelain', '--no-follow-tags', '--no-force', '--recurse-submodules=no', '--', intent.remote, ref];
    output = await git(root, args, signal, true);
  }

  return redact(output) || plan.label + ' 已完成。';
}
