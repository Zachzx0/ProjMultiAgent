import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { action, desktop, fixture, openView, panel } from './fixture.mjs';
import { editorBinary } from './editor-bin.mjs';

const { root, alpha, beta, empty, home } = await fixture();
const bin = editorBinary();
const running = [];
const client = await startDesktop();
const view = await openView(client);
const call = panel.bind(null, client, view);
const workspace = join(root, 'ChatManager-Phase2.code-workspace');

async function startDesktop(directory = root) {

  let bridge;

  if (process.argv.includes('--native')) {
    const { connectNative } = await import('./native.mjs');
    bridge = await connectNative(directory, alpha, home);
  } else {
    bridge = await desktop(home);
  }

  return bridge;
}

async function launch(name, project) {

  const data = join(root, 'profile-' + name);
  await mkdir(join(data, 'User'), { recursive: true });
  await writeFile(join(data, 'User/settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'workbench.colorTheme': 'Default Dark Modern',
    'window.restoreWindows': 'none',
  }));
  const processOptions = {
    env: { ...process.env, CHATMANAGER_TEST_ROOT: root, CHATMANAGER_TEST_WINDOW: name },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  };
  const child = spawn(bin, [
    '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-extensions',
    // 只在本次生成的空目录和新配置中运行受信任工作区用例。
    '--disable-workspace-trust',
    '--user-data-dir=' + data, '--extensions-dir=' + join(root, 'extensions-' + name),
    '--extensionDevelopmentPath=' + resolve('apps/chatmanager/vscode'),
    '--extensionTestsPath=' + resolve('tests/chatmanager/ide-host.cjs'), project,
  ], processOptions);
  child.stdout.on('data', report);
  child.stderr.on('data', report);
  child.once('error', report);
  running.push(child);
  return child;
}

function report(data) {

  const text = String(data);

  if (/Error|not trusted|reject|extension host|assertion|failed/i.test(text)) {
    console.log(text.slice(0, 650));
  }
}

function signal(name) {

  return writeFile(join(root, name), '1');
}

async function waitReady(file, child) {

  const deadline = Date.now() + 60000;

  while (!existsSync(join(root, file))) {
    if (child.exitCode !== null) {
      throw new Error(`${file} · host exited ${child.exitCode}`);
    }

    if (Date.now() > deadline) {
      throw new Error('timeout ' + file);
    }

    await delay(200);
  }

  console.log(file, await readFile(join(root, file), 'utf8'));
}

async function waitExit(child) {

  const deadline = Date.now() + 20000;

  while (child.exitCode === null) {
    if (Date.now() > deadline) {
      throw new Error('隔离测试窗口未退出');
    }

    await delay(200);
  }

  assert.equal(child.exitCode, 0);
}

async function expectCount(binding, editors) {

  let data;
  const deadline = Date.now() + 10000;

  do {
    data = await call({ op: 'read', binding });

    if (data.current.editors === editors) {
      break;
    }

    await delay(250);
  } while (Date.now() < deadline);

  assert.equal(data.current.editors, editors);
  assert.equal(data.current.desktops, 1);
  console.log('PID', data.pid, 'instance', data.instance, 'editor clients', editors);
}

async function prepareReopen(binding, requirement, session) {

  const plan = action(binding, 'change', {
    action: 'session', requirement, session, version: 3, name: '重开验证', stage: '计划',
  });
  await call(plan);
  await call(action(binding, 'change', {
    action: 'send', requirement, session: plan.id, version: 4, text: '验收重开后的计划和输入',
  }));
  const confirmed = await call(action(binding, 'change', {
    action: 'confirm', requirement, session: plan.id, version: 5,
  }));
  const draft = action(binding, 'draft', {
    requirement, session: confirmed.receipt, version: 0, text: '只保存在输入框，不发送',
  });
  const result = await call(draft);
  await writeFile(join(root, 'selection'), requirement + '/' + confirmed.receipt);
  await call({ op: 'close' });
  return result;
}

async function verifyReopen(bridge, saved) {

  const reopened = await openView(bridge);
  const read = panel.bind(null, bridge, reopened);
  const chosen = await read({ op: 'choose', project: saved.current.project.id });
  assert.notEqual(chosen.instance, saved.instance);
  const { requirement, session, cursor } = saved.current.library.focus;
  const { binding } = chosen.current;
  const state = await read({ op: 'focus', binding, requirement, session });
  assert.deepEqual(state.current.library.book, saved.current.library.book);
  assert.deepEqual(state.current.library.draft, saved.current.library.draft);
  assert.notEqual(state.current.library.focus.cursor, cursor);

  const editor = await launch('reopen', alpha);
  await waitReady('reopen-rendered', editor);
  const shared = await read({ op: 'read', binding });
  assert.equal(shared.current.editors, 1);
  assert.equal(shared.current.desktops, 1);
  await signal('reopen-finish');
  await waitExit(editor);
  await read({ op: 'close' });
  console.log('PASS 2.1 · new service', state.instance, 'PID', state.pid, 'real VS Code reopened', session,
    'desktop restored plan, timestamps and input', draftSummary(state.current.library));
}

function draftSummary(library) {

  return { draftVersion: library.draft.version, revision: library.revision };
}

async function releaseHosts(bridge) {

  await bridge.close();

  for (const child of running) {
    if (child.exitCode === null) {
      await signal('abort');
      child.stdout.unref();
      child.stderr.unref();
      child.unref();
    }
  }
}

async function verifyProjectSwitch(first) {

  const extra = await openView(client);
  const initial = await panel(client, extra, { op: 'grant', path: empty });
  await panel(client, extra, { op: 'leave', binding: initial.current.binding });
  const created = await panel(client, extra, { op: 'createProject', name: 'A-Shared', path: empty, bNewFolder: false });
  await writeFile(join(root, 'shared-path'), empty);
  await signal('choose-shared');
  await waitReady('multi-chosen', first);
  const status = await panel(client, extra, { op: 'read', binding: created.current.binding });
  assert.equal(status.current.editors, 1);
  await panel(client, extra, { op: 'close' });
  console.log('PASS real VS Code shared workspace selection and folder reconnect');
}

let saved;

try {
  await writeFile(workspace, JSON.stringify({ folders: [{ path: alpha, name: '甲' }, { path: beta, name: '乙' }] }));
  const first = await launch('multi', workspace);
  const second = await launch('single', alpha);
  await Promise.all([waitReady('multi-ready', first), waitReady('single-ready', second)]);
  const catalog = await call({ op: 'catalog' });
  assert.equal(catalog.projects.length, 2);
  const alphaState = await call({ op: 'grant', path: alpha });
  const { binding } = alphaState.current;
  await expectCount(binding, 2);
  const request = action(binding, 'change', { requirement: '', version: 0, name: '跨端联调', action: 'new' });
  const created = await call(request);
  const { requirement, session } = created.current.library.focus;
  await call(action(binding, 'change', { requirement, session, version: 1, action: 'send', text: '桌面发出的联调消息' }));
  await writeFile(join(root, 'selection'), requirement + '/' + session);
  await signal('check-revision');
  await waitReady('multi-selected', first);
  await waitReady('single-selected', second);
  await call(action(binding, 'change', { requirement, session, version: 2, action: 'rename', name: '跨端同步成功' }));
  await waitReady('multi-rendered', first);
  await waitReady('single-rendered', second);
  await signal('close-tab');
  await waitReady('multi-tab-closed', first);
  await expectCount(binding, 2);
  await signal('remove-root');
  await waitReady('multi-single', first);
  await expectCount(binding, 2);
  await call({ op: 'leave', binding });
  const roots = await call({ op: 'catalog' });
  assert.equal(roots.projects.length, 1);
  assert.equal(roots.projects[0].path, alpha);
  const resumed = await call({ op: 'choose', project: alphaState.current.project.id });

  if (process.argv.includes('--selection')) {
    await verifyProjectSwitch(first);
  }

  await signal('single-finish');
  await waitExit(second);
  await expectCount(resumed.current.binding, 1);
  await signal('multi-finish');
  await waitExit(first);
  await expectCount(resumed.current.binding, 0);
  console.log('PASS real VS Code, v2 selection and rename, multi-root, tab close, root removal, two windows, shutdown');

  if (process.argv.includes('--reopen')) {
    saved = await prepareReopen(resumed.current.binding, requirement, session);
  }
} finally {
  await releaseHosts(client);
}

if (saved) {
  const directory = join(root, 'reopening');
  await mkdir(directory);
  console.log('Waiting for the isolated service to stop after its five-minute idle timeout');
  await delay(305000);
  const bridge = await startDesktop(directory);

  try {
    await verifyReopen(bridge, saved);
  } finally {
    await releaseHosts(bridge);
  }
}
