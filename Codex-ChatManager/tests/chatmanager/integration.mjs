import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { openBrowser } from '../edge.mjs';
import { action, desktop, fixture, openView, panel, resource, runtime } from './fixture.mjs';

const { root, home, alpha, beta, empty, Channel } = await fixture();
const channels = [];
const client = await startDesktop();

async function startDesktop() {

  let bridge;

  if (process.argv.includes('--native')) {
    const { connectNative } = await import('./native.mjs');
    bridge = await connectNative(root, alpha, home);
  } else {
    bridge = await desktop(home);
  }

  return bridge;
}

async function editor(path) {

  const channel = await Channel.open('VS Code', runtime, process.execPath);
  channels.push(channel);
  const view = await channel.request({ op: 'workspace', path });
  return { view, channel, binding: view.current.binding };
}

async function verifyBoundaries() {

  const definitions = await client.listTools();
  assert.deepEqual(definitions.tools[0]._meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }]);
  assert.deepEqual(definitions.tools[1]._meta.ui.visibility, ['app']);
  const bad = await client.callTool({ name: 'open_chatmanager', arguments: { op: 'grant', path: alpha } });
  assert.equal(bad.isError, true);

  for (const op of ['grant', 'scope', 'decide']) {
    await assert.rejects(panel(client, randomUUID(), { op, path: alpha }), /已过期/);
  }

  const view = await openView(client);
  await assert.rejects(panel(client, view, { op: 'workspace', path: alpha }), /请求格式/);
  await assert.rejects(panel(client, view, { op: 'grant', path: '../other' }), /完整路径/);
  await assert.rejects(panel(client, view, { op: 'grant', path: '\\\\server\\share' }), /本机/);
  await panel(client, view, { op: 'close' });
  await assert.rejects(panel(client, view, { op: 'catalog' }), /已过期/);
  console.log('PASS public entry, hidden tool, forged and closed view, directory checks');
}

async function verifyCoordination() {

  const view = await openView(client);
  const call = panel.bind(null, client, view);
  const [a, b, a2, desktopState] = await Promise.all([
    editor(alpha), editor(beta), editor(alpha), call({ op: 'catalog' }),
  ]);
  const identity = a.view.instance;
  assert.equal(identity, b.view.instance);
  assert.equal(identity, a2.view.instance);
  assert.equal(identity, desktopState.instance);
  assert.equal(a.view.pid, desktopState.pid);
  assert.notEqual(a.view.current.project.id, b.view.current.project.id);
  assert.equal(a.view.current.project.id, a2.view.current.project.id);
  const list = await call({ op: 'catalog' });
  assert.equal(list.projects.length, 2);
  await assert.rejects(call({ op: 'choose', project: a.view.current.project.id }), /先在桌面/);
  await assert.rejects(a.channel.request({ op: 'catalog' }), /当前工作区/);
  const selected = await call({ op: 'grant', path: alpha });
  const binding = selected.current.binding;
  assert.equal(selected.current.editors, 2);
  assert.equal(selected.current.desktops, 1);
  await assert.rejects(call({ op: 'grant', path: beta }), /先离开/);
  const create = action(a.binding, 'create', { text: '背包搜索' });
  const made = await a.channel.request(create);
  const topic = made.receipt;
  const again = await a.channel.request(create);
  assert.equal(again.current.revision, 1);
  await assert.rejects(a.channel.request({ ...create, text: '另一个需求' }), /同一请求/);
  const unrelated = action(b.binding, 'message', { topic, text: '不能串项目' });
  await assert.rejects(b.channel.request(unrelated), /不属于/);
  await assert.rejects(b.channel.request(create), /已失效/);
  const ask = await call(action(binding, 'review', { topic }));
  const target = ask.receipt;
  const confirm = action(a.binding, 'decide', { target, topic, result: 'confirm' });
  const cancel = action(binding, 'decide', { target, topic, result: 'cancel' });
  const settled = await Promise.allSettled([call(cancel), a.channel.request(confirm)]);
  assert.deepEqual([settled[0].status, settled[1].status].sort(), ['fulfilled', 'rejected']);
  const final = await call({ op: 'read', binding });
  assert.equal(final.current.entries.length, 3);
  assert.equal(final.current.entries[2].target, target);
  const fromEditor = await a2.channel.request({ op: 'read', binding: a2.binding });
  assert.deepEqual(fromEditor.current.entries, final.current.entries);
  console.log('PASS simultaneous launch, one instance', identity, 'PID', final.pid, 'one decision', final.current.entries[2].id);

  await call({ op: 'leave', binding });
  const other = await call({ op: 'grant', path: empty });
  assert.equal(other.current.entries.length, 0);
  await assert.rejects(call(cancel), /已失效/);
  await call(action(other.current.binding, 'create', { text: '全新项目' }));
  await call({ op: 'close' });
  await delay(200);
  const second = await openView(client);
  const back = await panel(client, second, { op: 'choose', project: other.current.project.id });
  assert.match(back.current.lastChange, /最后一端已断开/);
  assert.equal(back.current.entries.length, 1);
  await panel(client, second, { op: 'close' });
  b.channel.close();
  a2.channel.close();
  console.log('PASS project switch, reject stale operation, last departure and reconnect');
  return { a, topic };
}

async function fixturePage(route) {

  await route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<body style="margin:0"><iframe id="panel" sandbox="allow-scripts" style="width:100%;height:100vh;border:0"></iframe></body>',
  });
}

function stopPanel() {

  return window.shutdownPanel();
}

function lightAppearance() {

  window.setAppearance({ theme: 'light', safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 78 } });
}

const errors = [];

function capture(error) {

  errors.push(String(error));
}

async function confirmAction(frame, title) {

  const dialog = frame.getByRole('dialog');
  await dialog.getByRole('button', { name: title, exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}

function scrollToStart(feed) {

  feed.scrollTop = 0;
}

function scrollPosition(feed) {

  return { offset: feed.scrollTop, max: feed.scrollHeight - feed.clientHeight };
}

async function checkHistory(frame, a, topic) {

  const feed = frame.getByRole('log');
  const note = '历史消息'.repeat(100);
  await a.channel.request(action(a.binding, 'message', { topic, text: note }));
  await frame.getByText(note, { exact: true }).waitFor();
  const bottom = await feed.evaluate(scrollPosition);
  assert.ok(bottom.max > 50);
  assert.ok(bottom.offset >= bottom.max - 2);
  await feed.evaluate(scrollToStart);
  await delay(100);

  const text = '查看历史时到达的新消息';
  await a.channel.request(action(a.binding, 'message', { topic, text }));
  await frame.getByText(text, { exact: true }).waitFor();
  const top = await feed.evaluate(scrollPosition);
  assert.equal(top.offset, 0);
  console.log('PASS incoming messages preserve scroll position while reading history');
}

async function checkDismiss(frame, a) {

  const before = await a.channel.request({ op: 'read', binding: a.binding });
  await frame.getByRole('button', { name: '发起验收' }).click();
  await confirmAction(frame, '取消');
  const after = await a.channel.request({ op: 'read', binding: a.binding });
  assert.equal(before.current.revision, after.current.revision);
}

async function checkPanel(page, a, topic) {

  const bridge = await build({
    entryPoints: ['tests/chatmanager/app-bridge.mjs'], bundle: true, write: false, format: 'iife',
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', capture);
  await page.exposeFunction('forwardToDesktop', client.callTool.bind(client));
  await page.exposeFunction('chatmanagerHtml', resource.bind(null, client));
  await page.route('https://chatmanager.localhost/**', fixturePage);
  await page.goto('https://chatmanager.localhost/');
  await page.addScriptTag({ content: bridge.outputFiles[0].text });
  const frame = page.frameLocator('#panel');
  await frame.getByText('连接本机项目', { exact: true }).waitFor();
  await frame.locator('.project').filter({ hasText: 'Demo' }).first().click();
  await frame.getByRole('button', { name: '双端联调' }).click();
  await frame.getByText('联调会话', { exact: true }).waitFor();
  const send = action(a.binding, 'message', { topic, text: '清空输入应恢复全部道具。' });
  await a.channel.request(send);
  await frame.getByText(send.text, { exact: true }).waitFor();
  const input = frame.getByLabel('测试消息', { exact: true });
  await input.fill('在桌面面板确认。');
  await input.press('Enter');
  await frame.getByText('在桌面面板确认。', { exact: true }).waitFor();
  const ask = await a.channel.request(action(a.binding, 'scope', { topic }));
  await frame.getByRole('button', { name: '查看请求' }).click();
  await confirmAction(frame, '确认');
  const latest = await a.channel.request({ op: 'read', binding: a.binding });
  assert.equal(latest.current.entries.at(-1).target, ask.receipt);
  assert.equal(latest.current.entries.at(-1).result, 'confirm');
  assert.equal(latest.current.entries.at(-1).author, 'Codex');
  assert.equal(latest.current.entries.at(-3).text, '在桌面面板确认。');
  await page.screenshot({ path: join(root, 'bridge.png') });
  await page.setViewportSize({ width: 355, height: 710 });
  await page.evaluate(lightAppearance);
  await checkDismiss(frame, a);
  await frame.getByRole('button', { name: '发起验收' }).click();
  await confirmAction(frame, '发起请求');
  const requested = await a.channel.request({ op: 'read', binding: a.binding });
  const decision = action(a.binding, 'decide', { topic, target: requested.current.entries.at(-1).id, result: 'cancel' });
  await a.channel.request(decision);
  await frame.getByText(new RegExp(decision.id.slice(0, 8))).waitFor();
  const area = await frame.locator('.compose').boundingBox();
  assert.ok(area.y + area.height <= 710 - 78);
  await page.screenshot({ path: join(root, 'narrow.png') });
  await checkHistory(frame, a, topic);
  await frame.getByRole('button', { name: '切换项目' }).click();
  await frame.locator('#path').fill(beta);
  await frame.getByRole('button', { name: '连接项目', exact: true }).click();
  await confirmAction(frame, '授权并连接');
  assert.equal(await frame.getByText(send.text).count(), 0);
  await frame.getByRole('button', { name: '新建需求' }).click();
  await frame.getByLabel('需求名称').fill('另一个需求');
  await confirmAction(frame, '创建并打开');
  await frame.getByText('联调会话', { exact: true }).waitFor();
  await page.evaluate(stopPanel);
  assert.deepEqual(errors, []);
  console.log('PASS simulated MCP AppBridge, real stdio, Chinese input, two-way decisions, 355px, safe area, empty project');
}

let browser;

try {
  const { a, topic } = await verifyCoordination();
  await verifyBoundaries();
  browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1060, height: 760 } });

  try {
    await checkPanel(page, a, topic);
  } catch (error) {
    console.error(errors);
    await page.screenshot({ path: join(root, 'error.png') });
    throw error;
  }

  for (const folder of [alpha, beta, empty]) {
    assert.deepEqual(await readdir(folder), []);
  }
} finally {
  for (const channel of channels) {
    channel.close();
  }

  if (browser) {
    await browser.close();
  }

  await client.close();
}
