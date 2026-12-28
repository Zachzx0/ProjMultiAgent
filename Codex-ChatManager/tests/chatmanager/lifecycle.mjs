import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, rename, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { action, desktop, fixture, openView, panel, runtime } from './fixture.mjs';

const { root, home, alpha, beta, empty, Channel } = await fixture();
const paths = [alpha];
const client = await desktop(home, paths);

function lastEvent(id) {

  const database = new DatabaseSync(join(home, 'workspace.sqlite'), { readOnly: true });
  let row;

  try {
    database.exec('PRAGMA busy_timeout=1500');
    row = database.prepare('SELECT lastChange FROM projects WHERE id=?').get(id);
  } finally {
    database.close();
  }

  return row.lastChange;
}

async function waitForLeave(id, timeout) {

  const start = Date.now();

  while (!lastEvent(id).includes('最后一端已断开')) {
    if (Date.now() - start > timeout) {
      throw new Error('未在时限内检测到最后一个客户端离开');
    }

    await delay(100);
  }

  return Date.now() - start;
}

async function testDirectories() {

  const alias = join(root, '别名');
  const nested = join(alpha, '子目录');
  await mkdir(nested);
  await symlink(alpha, alias, 'junction');
  const view = await openView(client);
  const call = panel.bind(null, client, view);
  const catalog = await call({ op: 'catalog' });
  assert.equal(catalog.suggested, alpha);
  assert.equal(catalog.projects.length, 0);
  paths.push(beta);
  const ambiguous = await call({ op: 'catalog' });
  assert.equal(ambiguous.suggested, '');
  const original = await call({ op: 'grant', path: alias });
  const project = original.current.project;
  assert.equal(project.path, alpha);
  await call(action(original.current.binding, 'create', { text: '项目甲' }));
  const book = await call(action(original.current.binding, 'change', {
    action: 'new', version: 0, requirement: '', name: '受路径保护的需求',
  }));
  await call({ op: 'leave', binding: original.current.binding });
  const child = await call({ op: 'grant', path: nested });
  assert.notEqual(child.current.project.id, project.id);
  assert.equal(child.current.entries.length, 0);
  assert.deepEqual(child.current.library.records, []);
  const lookup = { op: 'focus', requirement: book.receipt, session: '' };
  await assert.rejects(call({ ...lookup, binding: child.current.binding }), /没有此需求/);
  await assert.rejects(call({ ...lookup, binding: original.current.binding }), /失效/);
  await call({ op: 'leave', binding: child.current.binding });
  const again = await call({ op: 'grant', path: alpha });
  assert.equal(again.current.project.id, project.id);
  assert.equal(again.current.revision, 1);
  assert.equal(again.current.library.records[0].id, book.receipt);
  await call({ op: 'leave', binding: again.current.binding });
  const replaced = await call({ op: 'grant', path: empty });
  const binding = replaced.current.binding;
  // 这里只重命名 fixture 刚在独立临时根目录中创建的空目录。
  assert.equal(empty, join(root, '空项目'));
  await rename(empty, join(root, '原目录'));
  await mkdir(empty);
  await assert.rejects(call({ op: 'read', binding }), /项目路径已变化/);
  await assert.rejects(call(action(binding, 'create', { text: '错误项目' })), /项目路径已变化/);
  await assert.rejects(call({ ...lookup, binding }), /项目路径已变化/);
  await call({ op: 'leave', binding });
  await assert.rejects(call({ op: 'choose', project: replaced.current.project.id }), /项目路径已变化/);
  await call({ op: 'close' });
  console.log('PASS verified single root, ambiguous roots, alias, nested root, directory replacement');
}

async function testHeartbeat() {

  const view = await openView(client);
  const call = panel.bind(null, client, view);
  const data = await call({ op: 'grant', path: beta });
  const { project, binding } = data.current;
  const observer = await Channel.open('VS Code', runtime, process.execPath);
  const other = await observer.request({ op: 'workspace', path: alpha });

  try {
    await call({ op: 'visibility', bHidden: true });
    await delay(17200);
    assert.equal(lastEvent(project.id), '');
    const hidden = await call({ op: 'read', binding });
    assert.equal(hidden.current.desktops, 1);
    await call({ op: 'visibility', bHidden: false });
    const elapsed = await waitForLeave(project.id, 20000);
    assert.ok(elapsed >= 14800);
    await assert.rejects(call({ op: 'read', binding }), /已过期/);
    const check = await observer.request({ op: 'read', binding: other.current.binding });
    assert.equal(check.current.editors, 1);
    assert.equal(check.current.revision, 1);
    console.log('PASS hidden 17.2s, lost heartbeat after', elapsed, 'ms, other project unaffected');
  } finally {
    observer.close();
  }
}

async function closeWhileReading(live, id) {

  const reader = new DatabaseSync(join(home, 'workspace.sqlite'), { readOnly: true });

  try {
    reader.exec('BEGIN');
    reader.prepare('SELECT lastChange FROM projects WHERE id=?').get(id);
    await live.close();
    await delay(180);
  } finally {
    reader.close();
  }
}

async function testClientExit(bWithReader) {

  const live = await desktop(home);
  const view = await openView(live);
  const name = bWithReader ? '只读检查期间退出' : '客户端退出';
  const project = join(root, name);
  await mkdir(project);
  const state = await panel(live, view, { op: 'grant', path: project });
  const start = Date.now();

  if (bWithReader) {
    await closeWhileReading(live, state.current.project.id);
  } else {
    await live.close();
  }

  await waitForLeave(state.current.project.id, 5000);
  console.log('PASS connection close', name, 'observed within', Date.now() - start, 'ms');
}

async function saveBook(bridge, binding) {

  const seed = await bridge.request(action(binding, 'change', {
    action: 'new', requirement: '', version: 0, name: '第二阶段恢复',
  }));
  const { session, requirement } = seed.current.library.focus;
  const create = action(binding, 'change', { action: 'session', session, requirement, name: '计划甲', stage: '计划', version: 1 });
  await bridge.request(create);
  const write = action(binding, 'change', { action: 'send', session: create.id, requirement, text: '保留任务', version: 2 });
  await bridge.request(write);
  const confirm = action(binding, 'change', { action: 'confirm', session: create.id, requirement, version: 3 });
  await bridge.request(confirm);
  const draft = action(binding, 'draft', { session: confirm.id, requirement, text: '异常退出前未发送的草稿', version: 0 });
  const saved = await bridge.request(draft);
  return saved.current.library;
}

async function verifyRecovery(channel, binding, saved) {

  const { requirement, session } = saved.focus;
  const selected = await channel.request({ op: 'focus', binding, requirement, session });
  assert.deepEqual(selected.current.library.book, saved.book);
  assert.deepEqual(selected.current.library.draft, saved.draft);
  assert.notEqual(selected.current.library.focus.cursor, saved.focus.cursor);
  await assert.rejects(channel.request({ op: 'context', binding, kind: 'list', cursor: saved.focus.cursor }), /范围已变更/);

  const fresh = await desktop(process.env.CHATMANAGER_HOME);

  try {
    const view = await openView(fresh);
    const opened = await panel(fresh, view, { op: 'grant', path: alpha });
    const data = await panel(fresh, view, { op: 'focus', binding: opened.current.binding, requirement, session });
    assert.deepEqual(data.current.library.book, saved.book);
    assert.deepEqual(data.current.library.draft, saved.draft);
    assert.equal(data.pid, selected.pid);
  } finally {
    await fresh.close();
  }

  console.log('PASS v2 · both clients recovered immutable plan and unsent draft, old read scope revoked');
}

async function testDaemonRecovery() {

  const directory = join(root, 'recovery');
  await mkdir(directory);
  process.env.CHATMANAGER_HOME = directory;
  const child = spawn(process.execPath, [join(runtime, 'service.cjs')], {
    cwd: runtime, windowsHide: true, stdio: 'ignore',
  });
  const exit = once(child, 'exit');
  let operation;
  let first;
  let saved;

  try {
    await delay(1000);
    const bridge = await Channel.open('VS Code', runtime, process.execPath);
    first = await bridge.request({ op: 'workspace', path: alpha });
    assert.equal(first.pid, child.pid);
    operation = action(first.current.binding, 'create', { text: '断线恢复' });
    await bridge.request(operation);
    saved = await saveBook(bridge, first.current.binding);
  } finally {
    // 只停止本函数创建的独立后台。
    child.kill();
    await exit;
  }

  const resumed = await Channel.open('VS Code', runtime, process.execPath);

  try {
    const recovered = await resumed.request({ op: 'workspace', path: alpha });
    assert.notEqual(first.instance, recovered.instance);
    assert.equal(recovered.current.entries[0].id, operation.id);
    await assert.rejects(resumed.request(operation), /已失效/);
    const again = await resumed.request({ ...operation, binding: recovered.current.binding });
    assert.equal(again.current.revision, 1);
    await verifyRecovery(resumed, recovered.current.binding, saved);
    console.log('PASS own daemon stopped, new writer recovered original receipt, duplicate suppressed');
  } finally {
    resumed.close();
    process.env.CHATMANAGER_HOME = home;
  }
}

try {
  await testDirectories();
  await testClientExit(false);
  await testClientExit(true);
  await testHeartbeat();
  await testDaemonRecovery();
} finally {
  await client.close();
}
