import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, writeFile, appendFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openBrowser } from './edge.mjs';
import { launch, shutdown, api } from './service.mjs';

await mkdir('.sandbox', { recursive: true });
const directory = await mkdtemp(resolve('.sandbox/persist-'));
const home = join(directory, 'local');
const logs = join(home, 'sessions');
const env = { CODEX_HOME: home, CODEX_HUB_DATA: join(directory, 'hub'), HUB_FILES_ONLY: '1' };
await mkdir(logs, { recursive: true });
const stamp = Date.now();
const file = join(logs, 'rollout-shared.jsonl');
const held = Promise.withResolvers();
const release = Promise.withResolvers();
let bWaiting = true;

function entry(text, time) {

  return JSON.stringify({
    type: 'event_msg', timestamp: new Date(time).toISOString(), payload: { type: 'agent_message', message: text },
  }) + '\n';
}

function header(id, title, root) {

  const payload = { id, title, originator: 'codex_vscode', source: 'vscode', cwd: 'D:/Studio/' + root };
  return JSON.stringify({ type: 'session_meta', payload }) + '\n';
}

async function populate() {

  let text = header('shared', '共享记录', 'Shared');
  const special = '<script>document.body.remove()</script> ![像素](https://example.invalid/a.png) [URL](javascript:alert(1))';

  for (let i = 0; i < 127; i += 1) {
    const content = i === 126 ? special : '消息序号 ' + i;
    text += entry(content, stamp + i);
  }

  await writeFile(file, text);
  const pending = [];

  for (let index = 0; index < 69; index += 1) {
    const key = 'case-' + index;
    const row = header(key, '会话样本 ' + index, 'Client') + entry('内容 ' + index, stamp - index - 5);
    pending.push(writeFile(join(logs, 'rollout-' + key + '.jsonl'), row));
  }

  await Promise.all(pending);
}

async function holdDetail(route) {

  const payload = route.request().postDataJSON();

  if (payload.name === 'hub_detail') {
    if (payload.args.id === 'case-2') {
      if (bWaiting) {
        bWaiting = false;
        held.resolve();
        await release.promise;
      }
    }
  }

  await route.continue();
}

function scrollToOld(element) {

  element.scrollTop = 80;
}

function position(element) {

  return element.scrollTop;
}

function countRisk(element) {

  return element.querySelectorAll('script,img[src^="https"],a[href^="javascript:"]').length;
}

function row(page, title) {

  return page.locator('.session-body').filter({ has: page.getByText(title, { exact: true }) });
}

async function local(name, args = {}) {

  const response = await api(service.url, name, args);
  assert.ok(response.ok, name + ' ' + response.status);
  return response.json();
}

async function scenarios(page) {

  await local('hub_sync');
  const original = await readFile(file, 'utf8');

  for (const group of ['客户端', '服务器']) {
    await local('hub_roots', { kind: 'workspace', name: group, roots: ['D:/Studio/Shared'], requestId: group });
  }

  await page.route('**/api', holdDetail);
  await page.goto(service.url);
  const title = page.getByRole('heading', { name: '共享记录' });
  await title.waitFor();
  const history = page.locator('.log');
  assert.equal(await history.evaluate(countRisk), 0);
  await page.getByRole('button', { name: '加载更早的消息' }).click();
  await page.locator('.log .markdown').getByText('消息序号 7', { exact: true }).waitFor();
  await history.evaluate(scrollToOld);
  await page.getByRole('button', { name: '跳至最新消息' }).waitFor();
  await appendFile(file, entry('增量到达', stamp + 999));
  await local('hub_sync');
  await history.getByText('增量到达').waitFor();
  assert.ok(await history.evaluate(position) < 320, '阅读位置应保持在顶部附近');
  assert.ok((await readFile(file, 'utf8')).startsWith(original));

  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.insertText('共享草稿');
  await row(page, '会话样本 2').click();
  await held.promise;
  await row(page, '会话样本 3').click();
  await page.getByRole('heading', { name: '会话样本 3' }).waitFor();
  release.resolve();
  await delay(500);
  assert.ok(await page.getByRole('heading', { name: '会话样本 3' }).isVisible());
  assert.doesNotMatch(await editor.innerText(), /共享草稿/);
  await row(page, '共享记录').click();
  await editor.getByText('共享草稿').waitFor();
  assert.equal((await local('get_session', { id: 'shared' })).draft, '');

  await page.getByRole('button', { name: '设置与同步' }).click();
  await page.getByRole('button', { name: '批量设置初始阶段' }).click();
  await page.locator('.batch-row').filter({ hasText: '共享记录' }).locator('input').check();
  await page.getByLabel('初始阶段', { exact: true }).selectOption('Planning');
  await page.getByRole('button', { name: '为选中会话设置阶段' }).click();
  await page.locator('.phase-btn').getByText('计划中').waitFor();
  await page.getByRole('button', { name: '加载更多会话' }).click();
  await row(page, '会话样本 68').waitFor();
  await page.setViewportSize({ width: 390, height: 720 });
  await page.getByRole('button', { name: '返回会话列表' }).click();
  await row(page, '会话样本 68').scrollIntoViewIfNeeded();
  const before = await page.locator('.sessions').evaluate(position);
  await row(page, '会话样本 68').click();
  await page.getByRole('button', { name: '返回会话列表' }).click();
  const after = await page.locator('.sessions').evaluate(position);
  assert.ok(before > 5000);
  assert.ok(Math.abs(before - after) < 4);
  console.log('Long history and list, old position, unsafe content, delayed response, drafts, batch and back passed');
}

await populate();
let service = await launch(false, env);
const browser = await openBrowser();
const page = await browser.newPage();
page.setDefaultTimeout(7000);

try {
  await scenarios(page);
  await page.close();
  await shutdown(service.child);
  service = await launch(false, env);
  await local('hub_sync');

  for (const name of ['客户端', '服务器']) {
    const result = await local('list_sessions', { facets: { workspace: [name] } });
    assert.equal(result.total, 1);
    assert.equal(result.sessions[0].phase, 'Planning');
    assert.equal(result.sessions[0].summary, '增量到达');
  }

  assert.equal((await local('hub_detail', { id: 'shared' })).draft, '共享草稿');
  console.log('Restart retained both workspace mappings, drafts, messages and status');
} catch (error) {
  release.resolve();

  if (!page.isClosed()) {
    await page.screenshot({ path: '.sandbox/persistence-failed.png' });
  }

  throw error;
} finally {
  await browser.close();
  await shutdown(service.child);
}
