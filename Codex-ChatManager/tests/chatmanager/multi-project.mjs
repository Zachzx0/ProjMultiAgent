import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { action, desktop, fixture, openView, panel, runtime } from './fixture.mjs';

const { home, alpha, beta, Channel } = await fixture();
const client = await desktop(home);
const channels = [];

async function verifyActivation() {

  const file = join(home, 'workspace.sqlite');
  const deadline = Date.now() + 10000;

  while (!existsSync(file)) {
    assert.ok(Date.now() < deadline, '插件进程启动后应在首次打开面板之前创建后台数据库');
    await delay(100);
  }
}

async function verifyUpgrade() {

  const first = panel.bind(null, client, await openView(client));
  const second = panel.bind(null, client, await openView(client));
  const created = await first({ op: 'createProject', name: '导航', path: '', bNewFolder: false });
  const { project, binding } = created.current;
  assert.ok(project.bStandalone);
  const other = await second({ op: 'choose', project: project.id });
  assert.equal(other.instance, created.instance);
  const saved = await first(action(binding, 'create', { text: '寻路' }));
  const upgrade = { op: 'upgradeProject', binding, path: alpha, bNewFolder: true };
  await assert.rejects(first(upgrade));
  const before = await first({ op: 'read', binding });
  assert.ok(before.current.project.bStandalone);

  const after = await first({ ...upgrade, bNewFolder: false });
  assert.equal(after.current.project.id, project.id);
  assert.equal(after.current.project.bStandalone, false);
  assert.deepEqual(after.current.entries, saved.current.entries);
  await assert.rejects(first({ ...upgrade, binding: after.current.binding, path: beta, bNewFolder: false }), /不能更换/u);
  await assert.rejects(second(action(other.current.binding, 'create', { text: '旧请求' })), /已失效/u);
  const refreshed = await second({ op: 'read', binding: other.current.binding });
  assert.equal(refreshed.current.project.path, alpha);
  assert.notEqual(refreshed.current.binding, other.current.binding);
  await first({ op: 'close' });
  await second({ op: 'close' });
  return after;
}

async function verifyWorkspace(after) {

  const call = panel.bind(null, client, await openView(client));
  const extra = await call({ op: 'createProject', name: '教程', path: alpha, bNewFolder: false });
  assert.equal(extra.current.entries.length, 0);
  const editor = await Channel.open('VS Code', runtime, process.execPath);
  channels.push(editor);
  const catalog = await editor.request({ op: 'workspaceChoices', path: alpha });
  assert.equal(catalog.instance, after.instance);
  assert.equal(catalog.projects.length, 2);
  await assert.rejects(editor.request({ op: 'workspace', path: alpha }), /多个项目/u);
  const project = after.current.project.id;
  await assert.rejects(editor.request({ op: 'workspace', path: beta, project }), /不属于/u);
  const joined = await editor.request({ op: 'workspace', path: alpha, project });
  assert.deepEqual(joined.current.entries, after.current.entries);
  await editor.request({ op: 'leave', binding: joined.current.binding });
  const next = await editor.request({ op: 'workspace', path: alpha, project: extra.current.project.id });
  assert.equal(next.current.entries.length, 0);
  await assert.rejects(editor.request({ op: 'read', binding: joined.current.binding }), /已失效/u);
}

try {
  await verifyActivation();
  const after = await verifyUpgrade();
  await verifyWorkspace(after);
  console.log('PASS activation, upgrade, stale bindings, shared directory and workspace selection');
} finally {
  for (const channel of channels) {
    channel.close();
  }

  await client.close();
}
