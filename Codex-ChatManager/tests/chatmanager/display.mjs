import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { openBrowser } from '../edge.mjs';
import { desktop, fixture } from './fixture.mjs';
import { openRig, task } from './rig.mjs';

const location = await fixture();
const { root, home, alpha, endpoint } = location;
const errors = [];
const modes = ['inline', 'fullscreen'];
const draft = '把关键词匹配改为忽略大小写。';
let greetings = 0;

function oldGreeting(socket) {

  greetings += 1;
  socket.end(JSON.stringify({ protocol: 1, challenge: randomUUID() }) + '\n');
}

async function testClient() {

  let client;

  if (process.argv.includes('--native')) {
    const { connectNative } = await import('./native.mjs');
    client = await connectNative(root, alpha, home);
  } else {
    client = await desktop(home);
  }

  return client;
}

async function panelResource(client) {

  const { contents } = await client.readResource({ uri: 'ui://chatmanager/workspace.html' });
  const meta = contents[0]._meta;
  assert.deepEqual(meta['openai/ui'], { availableDisplayModes: modes, preferredDisplayMode: 'inline' });
  assert.deepEqual(meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  return contents[0].text;
}

async function fixturePage(route) {

  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#1b1d22">
    <iframe id="panel" sandbox="allow-scripts" style="width:100%;height:100vh;border:0;display:block"></iframe>
    <div id="overlay" style="position:fixed;left:50%;transform:translateX(-50%);bottom:14px;height:55px;
      width:min(700px,90%);background:#34363b;color:#ddd;border-radius:28px;display:grid;place-content:center;
      font:14px sans-serif">Codex 输入框（模拟遮挡）</div>
  </body>`;
  await route.fulfill({ status: 200, contentType: 'text/html', body: html });
}

function capture(error) {

  errors.push(String(error));
}

function initialDisplay(availableDisplayModes) {

  window.initialAppearance = { theme: 'dark', displayMode: 'fullscreen', availableDisplayModes };
}

async function mount(page, client) {

  const bundle = await build({
    entryPoints: ['tests/chatmanager/app-bridge.mjs'], bundle: true, write: false, format: 'iife',
  });

  page.setDefaultTimeout(9000);
  page.on('pageerror', capture);
  await page.exposeFunction('forwardToDesktop', client.callTool.bind(client));
  await page.exposeFunction('chatmanagerHtml', panelResource.bind(null, client));
  await page.route('https://chatmanager.localhost/**', fixturePage);
  await page.goto('https://chatmanager.localhost/');
  await page.evaluate(initialDisplay, modes);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return page.frameLocator('#panel');
}

function button(frame, name) {

  return frame.getByRole('button', { name, exact: true });
}

async function verifyHeight(frame, expected) {

  const box = await frame.locator('#app').boundingBox();
  assert.equal(box.height, expected);
}

async function verifyRecovery(frame) {

  const alert = frame.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.textContent(), /旧后台.*协议 1.*需要 4/);
  assert.equal(await frame.locator('textarea').count(), 0);
  await verifyHeight(frame, 920 - 78);

  // 超过前台面板的 15 秒空闲期限，保活不能给旧后台续期。
  await delay(16500);
  assert.equal(greetings, 1);
  console.log('PASS protocol 1 refused · no plugin composer or repeated connections during the wait');
}

async function seedReview() {

  const rig = await openRig(location);

  try {
    await rig.configure();
    const parent = rig.create();
    const plan = rig.plan(parent, [task('恢复完整的道具列表', 'list.txt')]);
    rig.confirm(plan, 'T01');
    await rig.provider.calls[0].propose('list.txt', '全部道具');
    rig.control('T01', 'apply');
    rig.state('T01', '待验收');

    const editor = rig.change('session', parent, { stage: '计划', name: '背包搜索' });
    rig.change('send', editor, { text: '按名称搜索，清空搜索框时恢复完整列表。' });
  } finally {
    await rig.dispose();
  }
}

async function reopen(frame) {

  await button(frame, '重新连接').click();
  const catalog = frame.locator('.project').first();
  const studio = frame.locator('.cm-studio');
  await catalog.or(studio).first().waitFor();

  if (await catalog.isVisible()) {
    await catalog.click();
  }

  await studio.waitFor();
  await frame.getByTitle('全部展开').click();
  await frame.locator('.cm-tree').getByTitle('背包搜索', { exact: true }).click();
  await frame.getByLabel('会话消息输入').fill(draft);
  assert.equal(await frame.locator('textarea:visible').count(), 1);
  console.log('PASS same panel reconnected · one ChatManager composer, approved project and local draft');
}

function changeOverlap({ height, inset, availableDisplayModes }) {

  const layer = document.getElementById('overlay');
  layer.style.display = height ? 'grid' : 'none';
  layer.style.height = height + 'px';
  const bounds = layer.getBoundingClientRect();
  const items = [];

  if (height) {
    items.push({ x: bounds.x, y: bounds.y, width: bounds.width, height });
    items.push({ x: -20, y: 5, width: 10, height: 24 });
  }

  window.setAppearance({
    theme: 'dark', displayMode: 'fullscreen', availableDisplayModes,
    safeAreaInsets: { top: 0, right: 0, bottom: inset, left: 0 },
    'openai/occludingRects': items,
  });
}

async function overlap(page, frame, height, reserved, inset = 0, availableDisplayModes = modes) {

  await page.evaluate(changeOverlap, { height, inset, availableDisplayModes });
  await frame.locator('html[style*="--host-bottom: ' + reserved + 'px"]').waitFor({ state: 'attached' });
  const limit = page.viewportSize().height - reserved;
  await verifyHeight(frame, limit);
  return limit;
}

async function within(control, limit) {

  await control.waitFor();
  const box = await control.boundingBox();
  assert.ok(box.y >= 0, '控件超出顶部');
  assert.ok(box.y + box.height <= limit + 1, '控件被外层输入框遮挡 ' + JSON.stringify(box) + ' / ' + limit);
}

function keepMode(bKeepDisplay) {

  window.bKeepDisplay = bKeepDisplay;
}

function hasCardHeight() {

  return window.requestedHeight === 720;
}

async function verifyModes(page, frame) {

  await overlap(page, frame, 0, 0);
  await page.evaluate(keepMode, true);
  const inline = button(frame, '对话内显示');
  await inline.click();
  await frame.getByText(/Codex 未切换/).waitFor();
  await button(frame, '关闭提示').click();

  await page.evaluate(keepMode, false);
  await inline.click();
  const expand = button(frame, '全屏显示');
  await expand.waitFor();
  await page.waitForFunction(hasCardHeight);
  await page.setViewportSize({ width: 720, height: 720 });
  await frame.locator('.cm-tree').waitFor({ state: 'hidden' });
  await verifyHeight(frame, 720);
  assert.equal(await frame.getByLabel('会话消息输入').inputValue(), draft);
  await page.screenshot({ path: join(root, 'card.png') });

  await page.setViewportSize({ width: 355, height: 360 });
  await button(frame, '执行').click();
  const dialog = frame.getByRole('dialog');
  await within(dialog, 360);
  await button(dialog, '取消').click();
  await dialog.waitFor({ state: 'hidden' });

  await expand.click();
  await inline.waitFor();
  await page.setViewportSize({ width: 1230, height: 920 });
  await frame.locator('.cm-tree').waitFor();
  await overlap(page, frame, 55, 104, 104, ['fullscreen']);
  assert.equal(await frame.locator('.cm-display').count(), 0);
  assert.equal(await frame.getByLabel('会话消息输入').inputValue(), draft);
  console.log('PASS host mode selection · inline size, refusal, unsupported target and draft preservation');
}

async function verifyActions(page, frame) {

  let limit = await overlap(page, frame, 55, 77);
  await within(frame.locator('.cm-compose'), limit);
  await within(button(frame, '执行'), limit);
  await page.screenshot({ path: join(root, 'fullscreen.png') });

  await frame.locator('.cm-balloon').first().click({ button: 'right' });
  limit = await overlap(page, frame, 155, 177, 25);
  const menu = frame.getByRole('menu');
  await within(menu, limit);
  await button(menu, '取消').click();

  await button(frame, '确认计划').click();
  const dialog = frame.getByRole('dialog');
  await within(dialog, limit);
  await within(button(dialog, '确认并创建执行会话'), limit);
  await button(dialog, '取消').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 355, height: 780 });
  await frame.locator('.cm-tree').waitFor({ state: 'hidden' });
  limit = await overlap(page, frame, 116, 138);
  await within(button(frame, '发送'), limit);
  await within(button(frame, '执行'), limit);
  await page.screenshot({ path: join(root, 'narrow.png') });
  console.log('PASS layout · menu, plan confirmation, multiline composer, 355px controls');
}

async function verifyReview(page, frame) {

  await button(frame, '会话管理').click();
  await frame.locator('.cm-job').filter({ hasText: '待验收' }).first().click();
  const dialog = frame.getByRole('dialog');
  const accept = button(dialog, '验收通过');
  await dialog.getByText(/后台重启/).waitFor();
  assert.ok(await accept.isDisabled());

  // 数据由隔离后台预置。重启后只恢复这一条已写入且等待验收的合成任务。
  await dialog.getByRole('button', { name: /负责会话/ }).click();
  await button(frame, '执行队列').click();
  await button(frame, '继续执行').click();
  await button(frame, '暂停队列').waitFor();
  await frame.locator('.cm-queue .cm-job').first().click();
  await dialog.getByText('全部道具', { exact: true }).waitFor();

  const limit = await overlap(page, frame, 151, 173);
  await within(dialog, limit);
  await within(accept, limit);
  await within(button(dialog, '驳回'), limit);
  await page.screenshot({ path: join(root, 'review.png') });
  await accept.click();
  await dialog.waitFor({ state: 'hidden' });
  await frame.locator('.cm-queue .cm-job').filter({ hasText: '已验收' }).first().waitFor();
  console.log('PASS review · visible and clickable above a resized overlay, synthetic project only');
}

const server = createServer(oldGreeting);
const client = await testClient();
let browser;
let page;

try {
  server.listen(endpoint(realpathSync.native(home)));
  await once(server, 'listening');
  browser = await openBrowser();
  page = await browser.newPage({ viewport: { width: 1230, height: 920 } });
  const frame = await mount(page, client);
  await verifyRecovery(frame);
  server.close();
  await once(server, 'close');

  await seedReview();
  await reopen(frame);
  await verifyModes(page, frame);
  await verifyActions(page, frame);
  await verifyReview(page, frame);
  assert.deepEqual(errors, []);
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(root, 'error.png') });
  }

  console.error(errors);
  throw error;
} finally {
  if (server.listening) {
    server.close();
  }

  if (browser) {
    await browser.close();
  }

  await client.close();
}
