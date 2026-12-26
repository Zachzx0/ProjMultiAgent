import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { openBrowser } from '../edge.mjs';
import { action, desktop, fixture, resource, runtime } from './fixture.mjs';

const { root, home, alpha, Channel } = await fixture();
const native = join(root, 'history');
const out = join(root, 'downloads');
process.env.CHATMANAGER_CODEX_HOME = native;
process.env.CHATMANAGER_EXPORT_HOME = out;
const editor = await Channel.open('VS Code', runtime, process.execPath);
const { current } = await editor.request({ op: 'workspace', path: alpha });
const errors = [];

async function historyFile() {

  const id = randomUUID();
  const metadata = { type: 'session_meta', payload: { id, cwd: alpha, timestamp: '2026-12-24' } };
  const text = '仅引用关键字，忽略其余的历史。';
  const content = [{ type: 'input_text', text }];
  const message = { type: 'response_item', payload: { type: 'message', role: 'user', content } };
  await mkdir(join(native, 'sessions'), { recursive: true });
  await writeFile(join(native, 'sessions', 'rollout-' + id + '.jsonl'), JSON.stringify(metadata) + '\n' + JSON.stringify(message));
}

async function loadHost() {

  let result;

  if (process.argv.includes('--native')) {
    const { connectNative } = await import('./native.mjs');
    result = await connectNative(root, alpha, home);
  } else {
    result = await desktop(home);
  }

  return result;
}

async function stage(route) {

  await route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<body style="margin:0"><iframe id="panel" sandbox="allow-scripts" style="width:100%;height:100vh;border:0"></iframe></body>',
  });
}

function capture(error) {

  errors.push(String(error));
}

function button(frame, name) {

  return frame.getByRole('button', { name, exact: true });
}

async function confirm(frame, name) {

  const dialog = frame.getByRole('dialog');
  await button(dialog, name).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function connect(page, client) {

  const bundle = await build({
    entryPoints: ['tests/chatmanager/app-bridge.mjs'], bundle: true, write: false, format: 'iife',
  });
  page.setDefaultTimeout(9000);
  page.on('pageerror', capture);
  await page.exposeFunction('forwardToDesktop', client.callTool.bind(client));
  await page.exposeFunction('chatmanagerHtml', resource.bind(null, client));
  await page.route('https://chatmanager.localhost/**', stage);
  await page.goto('https://chatmanager.localhost/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const frame = page.frameLocator('#panel');
  await frame.locator('.project').first().click();
  await confirm(frame, '授权并连接');
  await frame.locator('.cm-tree-top .primary').click();
  await frame.getByLabel('需求名称').fill('背包搜索');
  await frame.getByLabel('需求说明').fill('在背包中按名称查找道具，清空时恢复完整列表。');
  await confirm(frame, '创建需求');
  return frame;
}

async function send(frame, text, shown = text) {

  const input = frame.getByLabel('会话消息输入');
  await input.fill(text);
  await input.press('Enter');
  await frame.locator('.cm-balloon').filter({ hasText: shown }).first().waitFor();
}

function selectPhrase(element, phrase) {

  const range = document.createRange();
  range.setStart(element.firstChild, 0);
  range.setEnd(element.firstChild, phrase.length);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

async function derive(frame, action, name, phrase = '') {

  const initial = frame.locator('.cm-balloon').first();

  if (phrase) {
    await initial.evaluate(selectPhrase, phrase);
  }

  await initial.click({ button: 'right', position: { x: 25, y: 15 } });
  await button(frame.locator('.cm-menu'), action).click();
  await frame.getByLabel('会话名称').fill(name);
  await confirm(frame, '创建会话');
  await frame.locator('.cm-heading h1').filter({ hasText: name }).first().waitFor();

  if (phrase) {
    assert.equal(await frame.locator('.cm-balloon').first().textContent(), phrase);
  }
}

async function plan(frame, page) {

  await send(frame, '支持按道具名称搜索，匹配时忽略大小写。');
  await derive(frame, '生成计划会话', '搜索匹配', '支持按道具名称搜索');

  const input = frame.getByLabel('会话消息输入');
  await input.fill('保留已输入内容');
  await frame.locator('.cm-side .cm-card').first().getByText('支持按道具名称搜索', { exact: false }).click({ button: 'right' });
  await button(frame, '引用到输入区').click();
  assert.match(await input.inputValue(), /^保留已输入内容\n> 支持按道具名称搜索/);
  await input.fill('');
  await send(frame, '清空关键词后恢复道具列表。');
  await frame.getByTitle('编辑 T01').click();
  await frame.getByLabel('验收条件').fill('大小写不影响匹配结果');
  await frame.getByLabel('预计文件范围').fill('src/inventory/search.ts');
  await confirm(frame, '保存任务');
  await frame.locator('.cm-side').getByText(/大小写不影响/).waitFor();
  await page.screenshot({ path: join(root, 'studio.png') });

  await button(frame, '确认计划').click();
  await confirm(frame, '确认并创建执行会话');
  await frame.getByText('依据已确认计划 v1').waitFor();
  const state = await editor.request({ op: 'read', binding: current.binding });
  assert.equal(state.current.library.records[0].sessions.length, 3);
  await frame.locator('.cm-scroll-tabs').getByTitle('搜索匹配', { exact: true }).click();
  await derive(frame, '新建讨论会话', '边界条件');
  console.log('PASS panel · new discussion, right-click derivation and quote, edit task, confirm frozen plan');
}

async function discussion(frame) {

  await send(frame, '结论：只匹配当前背包。', '只匹配当前背包。');
  await button(frame, '推送到上级讨论').click();
  await confirm(frame, '取消');
  await button(frame, '推送到上级讨论').click();
  await confirm(frame, '确认推送');

  await frame.getByTitle('本地上下文').click();
  const modal = frame.getByRole('dialog');
  await modal.getByText('搜索匹配', { exact: true }).first().waitFor();
  assert.equal(await modal.getByText(/执行 ·/).count(), 0);
  await modal.getByRole('searchbox').fill('支持按道具名称搜索');
  await button(modal, '引用到输入区').first().click();
  const draft = frame.getByLabel('会话消息输入');
  assert.match(await draft.inputValue(), /> 支持按道具名称搜索/);
  await draft.fill('');
  await frame.getByTitle('禁用会话', { exact: true }).click();
  await confirm(frame, '确认禁用');
  assert.ok(await frame.getByLabel('会话消息输入').isDisabled());
  await frame.getByTitle('启用会话', { exact: true }).click();
  await confirm(frame, '确认启用');
  console.log('PASS panel · conclusion, cancellation, publication, branch scope and explicit disable');
}

async function editConflict(frame, page) {

  await send(frame, '建议：增加历史记录');
  const own = frame.locator('.cm-side').getByRole('button').filter({ hasText: '增加历史记录' });
  await own.click();
  const modal = frame.getByRole('dialog');
  await modal.getByLabel('决定内容').fill('我的待核对文本');
  const { binding } = current;
  const records = await editor.request({ op: 'read', binding });
  const book = records.current.library.records[0];
  const seen = await editor.request({ op: 'focus', binding, requirement: book.id, session: '' });
  const item = seen.current.library.book.decisions[0];
  const change = action(binding, 'change', {
    action: 'decision', requirement: book.id, version: book.version, session: item.owner, target: item.id,
    text: '另一端已确认仅保存最近五条', state: '已确认', bPublic: false,
  });
  await editor.request(change);
  await button(modal, '保存决定').click();
  await modal.getByRole('alert').filter({ hasText: /另一端/ }).waitFor();
  await modal.locator('.cm-warning').filter({ hasText: '另一端已确认' }).waitFor();
  assert.equal(await modal.getByLabel('决定内容').inputValue(), '我的待核对文本');
  await page.screenshot({ path: join(root, 'conflict.png') });
  await confirm(frame, '取消');
  await frame.locator('.cm-side').getByText(/另一端已确认/).first().waitFor();
  console.log('PASS 2.7 · conflict in editor, local form preserved, cancelling keeps the other client correction');
}

async function treeOperations(frame) {

  const tree = frame.locator('.cm-tree');
  await tree.getByTitle('全部收起').click();
  assert.equal(await tree.locator('.node-link').count(), 0);
  await tree.getByTitle('全部展开').click();
  assert.equal(await tree.locator('.node-link').count(), 4);
  await tree.getByTitle('移入回收站 搜索匹配').click();
  await frame.getByRole('dialog').getByText(/涉及 3 个会话/).waitFor();
  await confirm(frame, '确认移入');
  assert.equal(await tree.locator('.node-link').count(), 1);
  assert.equal(await tree.getByTitle('折叠分支').count(), 0);
  await button(tree, '回收站').click();
  await button(tree, '恢复').click();
  await confirm(frame, '确认恢复');
  await tree.getByTitle('边界条件', { exact: true }).waitFor();
  await tree.getByTitle('需求操作').click();
  await button(frame.getByRole('dialog'), '归档').click();
  await confirm(frame, '确认归档');
  await button(tree, '已归档').click();
  await button(tree, '恢复').click();
  await confirm(frame, '确认恢复');
  await frame.locator('.cm-page h1').filter({ hasText: '背包搜索' }).waitFor();
  await tree.getByTitle('边界条件', { exact: true }).waitFor();
  console.log('PASS panel · expand and collapse, subtree count, trash and restore, requirement archive and recovery');
}

async function archive(frame) {

  await button(frame, '需求设置').click();
  await button(frame, '编辑需求').click();
  await frame.getByLabel('需求名称').fill('背包道具搜索');
  await confirm(frame, '保存修改');
  await button(frame, '导出 Markdown').click();
  const modal = frame.getByRole('dialog');
  const markdown = await modal.locator('pre').textContent();
  assert.match(markdown, /背包道具搜索/);
  assert.doesNotMatch(markdown, /只匹配当前背包/);
  await button(modal, '导出文件').click();
  await modal.getByText(/文件已导出/).waitFor();
  const [path] = await readdir(out);
  assert.equal(await readFile(join(out, path), 'utf8'), markdown);
  await modal.getByLabel('关闭对话框').click();

  await frame.getByTitle('搜索会话').click();
  await modal.getByRole('searchbox').fill('空关恢');
  await modal.locator('.cm-results button').filter({ hasText: '清空关键词' }).first().click();
  await frame.locator('.cm-message[data-mark="true"]').waitFor();
  console.log('PASS panel · edit requirement, export exact preview, fuzzy search and locate');
}

async function importSelection(frame) {

  await frame.getByTitle('引用 Codex 历史').click();
  const modal = frame.getByRole('dialog');
  await modal.locator('.cm-results button').first().click();
  const raw = modal.getByRole('textbox').first();
  await raw.press('Home');

  for (let index = 0; index < 6; index += 1) {
    await raw.press('Shift+ArrowRight');
  }

  await button(modal, '预览选文').click();
  assert.equal(await modal.locator('pre').textContent(), '仅引用关键字');
  await confirm(frame, '引用并新建讨论');
  await frame.locator('.cm-feed').getByText('仅引用关键字', { exact: true }).waitFor();
  assert.doesNotMatch(await frame.locator('.cm-feed').innerText(), /忽略其余/);
  console.log('PASS panel · real selection in fixture, only chosen text carried across');
}

function light() {

  window.setAppearance({ theme: 'light', safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 78 } });
}

function overflow(element) {

  return element.scrollWidth - element.clientWidth;
}

async function adjustTree(page, frame, width) {

  const grip = await frame.getByTitle('拖动调整列表宽度').boundingBox();
  const y = grip.y + 40;
  await page.mouse.move(grip.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(width, y, { steps: 5 });
  await page.mouse.up();

  const tree = await frame.locator('.cm-tree').boundingBox();
  const main = await frame.locator('.cm-main').boundingBox();
  assert.equal(tree.width, width);
  assert.equal(tree.width + main.width + grip.width, 1230);
  assert.ok(await frame.locator('.cm-main').evaluate(overflow) < 2);
}

async function simultaneousBranches(page, frame) {

  const tree = frame.locator('.cm-tree');
  const book = tree.locator('.cm-book-main').first();
  await book.locator('time[title^="最近修改"]').waitFor();
  await book.locator('small[title^="创建时间"] em').waitFor();
  assert.doesNotMatch(await book.innerText(), /创建时间/);
  await adjustTree(page, frame, 430);
  await adjustTree(page, frame, 270);
  await tree.locator('.cm-tree-top .primary').click();
  await frame.getByLabel('需求名称').fill('第二个独立需求');
  await confirm(frame, '创建需求');
  await tree.getByText('第二个独立需求', { exact: true }).waitFor();
  const open = tree.locator('.cm-book-main[aria-expanded="true"]');
  assert.equal(await open.count(), 2);
  const first = tree.locator('.cm-book-main').filter({ hasText: '背包道具搜索' });
  await first.click();
  assert.equal(await open.count(), 1);
  await first.click();
  assert.equal(await open.count(), 2);
  await tree.getByTitle('全部收起').click();
  assert.equal(await open.count(), 0);
  await tree.getByTitle('全部展开').click();
  assert.equal(await open.count(), 2);
  await tree.getByTitle('边界条件', { exact: true }).click();
  await frame.locator('.cm-heading h1').filter({ hasText: '边界条件' }).waitFor();
  console.log('PASS 5.6 · resize 270→430→270, two rows, two expanded trees, per-tree toggle and toolbar');
}

async function narrow(page, frame) {

  await page.setViewportSize({ width: 355, height: 780 });
  await page.evaluate(light);
  await frame.locator('.cm-tree').waitFor({ state: 'hidden' });
  await frame.getByTitle('需求列表', { exact: true }).click();
  assert.equal(await frame.locator('.cm-book-main[aria-expanded="true"]').count(), 2);
  await frame.getByTitle('收起需求列表').click();
  await button(frame, '会话要点').click();
  await frame.getByTitle('关闭要点').click();
  await send(frame, '窄屏面板可以继续输入。');
  const area = await frame.locator('.cm-compose').boundingBox();
  assert.ok(area.y + area.height <= 780 - 78);
  assert.ok(await frame.locator('.cm-main').evaluate(overflow) < 2);
  await page.screenshot({ path: join(root, 'narrow.png') });
  console.log('PASS panel · 355px, light theme, drawers, safe-area insets and composing');
}

const client = await loadHost();
let browser;
let page;

try {
  await historyFile();
  browser = await openBrowser();
  page = await browser.newPage({ viewport: { width: 1230, height: 920 } });
  const frame = await connect(page, client);
  await plan(frame, page);
  await discussion(frame);
  await editConflict(frame, page);
  await treeOperations(frame);
  await archive(frame);
  await importSelection(frame);
  await simultaneousBranches(page, frame);
  await narrow(page, frame);
  assert.deepEqual(errors, []);
  assert.deepEqual(await readdir(alpha), []);
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(root, 'error.png') });
  }

  console.error(errors);
  throw error;
} finally {
  if (browser) {
    await browser.close();
  }

  await client.close();
  editor.close();
}
