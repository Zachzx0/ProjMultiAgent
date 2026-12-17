import { strict as assert } from 'node:assert';
import { mkdir, readFile } from 'node:fs/promises';
import { openBrowser } from './edge.mjs';
import { launch, shutdown, api } from './service.mjs';

const errors = [];

function record(error) {

  errors.push(error.message);
}

function log(entry) {

  if (entry.type() === 'error') {
    const text = entry.text();

    if (!text.includes('favicon') && !text.includes('404')) {
      errors.push(text.slice(0, 200));
    }
  }
}

function button(page, name) {

  return page.getByRole('button', { name, exact: true });
}

async function checkViewport(page, width, height) {

  await page.setViewportSize({ width, height });
  assert.ok(await page.locator('body').evaluate(measure), '正文溢出');
}

function measure(body) {

  return body.scrollWidth === body.clientWidth;
}

function signal(element) {

  const style = getComputedStyle(element);
  return { color: style.backgroundColor, animation: style.animationName, border: style.boxShadow };
}

async function holdDetail(held, release, route) {

  if (route.request().postDataJSON().name === 'hub_detail') {
    if (!held.bCaptured) {
      held.bCaptured = true;
      held.resolve(route.request());
      await release.promise;
    }
  }

  await route.continue();
}

async function verifySwitch(page) {

  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  const handler = holdDetail.bind(null, held, release);
  const rows = page.locator('.session-body');
  const heading = page.locator('.chat-head h2');
  const original = await heading.textContent();

  await page.route('**/api', handler);
  await rows.nth(1).click();
  await page.locator('main[aria-busy="true"] [role="status"]').waitFor();
  assert.equal(await rows.nth(1).getAttribute('aria-current'), 'true');
  assert.equal(await heading.count(), 0);

  const delayed = await held.promise;
  // 等第二次选择完成后再返回第一次请求。
  await rows.first().click();
  await heading.waitFor();
  release.resolve();
  await delayed.response();
  await page.unroute('**/api', handler);
  await page.waitForTimeout(150);
  await page.waitForLoadState('networkidle');
  assert.equal(await heading.textContent(), original);
  assert.equal(await rows.first().getAttribute('aria-current'), 'true');
}

async function verifySignals(page) {

  const status = page.locator('.session .runtime');
  const pending = await status.locator('i').count();
  assert.ok(pending >= 6);
  const green = await page.locator('.session .r-running i').evaluate(signal);
  const waiting = await page.locator('.session .r-approval i').evaluate(signal);
  const input = await page.locator('.session .r-input i').evaluate(signal);
  const error = await page.locator('.session .r-error i').evaluate(signal);
  const stopped = await page.locator('.session .r-terminated i').evaluate(signal);
  assert.equal(green.color, 'rgb(10, 153, 78)');
  assert.equal(waiting.color, 'rgb(255, 207, 23)');
  assert.equal(waiting.animation, 'wait-signal');
  assert.deepEqual(input, waiting);
  assert.equal(error.color, 'rgb(211, 48, 56)');
  assert.equal(stopped.color, 'rgb(0, 0, 0)');
  assert.notEqual(stopped.border, 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await page.locator('.session .r-input i').evaluate(signal)).animation, 'none');
}

async function verifyFilters(page) {

  await button(page, '筛选条件').click();
  const box = page.getByRole('dialog');
  const start = box.getByLabel('会话创建时间开始日期');
  const end = box.getByLabel('会话创建时间结束日期');
  await start.fill('2030-05-31');
  await end.fill('2030-05-01');
  assert.equal(await button(page, '应用筛选').isDisabled(), true);
  await start.fill('2020-05-01');
  await box.getByLabel('会话激活时间开始日期').fill('2020-05-01');
  await box.getByLabel('会话激活时间结束日期').fill('2030-05-01');
  await box.getByText('主工作区', { exact: true }).click();
  await button(page, 'D:/Studio/Shared').click();
  await box.getByText('主工作区', { exact: true }).click();
  await box.getByText('Git 仓库', { exact: true }).click();
  await button(page, 'studio/Shared').click();
  await box.getByText('Git 仓库', { exact: true }).click();
  await button(page, 'VS Code').click();
  await button(page, '执行中').click();
  await button(page, '空闲').click();
  await page.screenshot({ path: '.sandbox/filters.png' });
  await button(page, '应用筛选').click();
  await page.locator('.count').filter({ hasText: /^1$/ }).waitFor();
  await page.locator('.session.selected .workspace').waitFor();
  await button(page, '筛选条件').click();
  assert.equal(await end.inputValue(), '2030-05-01');
  await button(page, '重置').click();
  await button(page, '应用筛选').click();
  await page.locator('.session').nth(8).waitFor();
}

async function smoke(browser, url) {

  const page = await browser.newPage({ viewport: { width: 1380, height: 900 }, acceptDownloads: true });
  page.setDefaultTimeout(5500);
  page.on('pageerror', record);
  page.on('console', log);

  try {
    await page.goto(url);
    await page.getByRole('heading', { name: '共享目录的会话同步' }).waitFor();
    assert.ok(!page.url().includes('#'));
    assert.equal(await page.locator('.session').count(), 9);
    const chosen = page.locator('.session.selected');
    assert.equal(await chosen.locator('.session-data > span').count(), 3);
    assert.equal(await chosen.locator('.row-name > time + .phase + strong').count(), 1);
    assert.equal(await chosen.locator('.row-activity > .runtime + time').count(), 1);
    assert.equal(await chosen.locator('.meta > .source + .workspace').count(), 1);
    assert.equal(await chosen.locator('.snippet, .session-avatar, .badge, .pin').count(), 0);
    assert.equal(await page.locator('.log-inner > .tool-group').count(), 1);
    assert.equal(await page.locator('.tool-group > details[open]').count(), 0);
    assert.equal(await page.locator('.tool-group pre').count(), 0);
    assert.match(await page.locator('.tool-group > details > summary').textContent(), /4 条操作记录/);
    await page.screenshot({ path: '.sandbox/home.png' });
    await verifySwitch(page);
    await verifySignals(page);
    await verifyFilters(page);
    const scope = page.getByLabel('主工作区', { exact: true });
    await scope.selectOption('main/D:/Studio/Shared');
    await page.getByRole('heading', { name: '共享目录的会话同步' }).waitFor();
    await button(page, '更改任务阶段').click();
    await button(page, '已完成').click();
    await page.locator('.phase-btn').getByText('已完成').waitFor();
    assert.equal(await page.locator('.session').count(), 2);
    await scope.selectOption('main/服务器');
    await page.locator('.session .workspace').filter({ hasText: '服务器' }).first().waitFor();
    await scope.selectOption('');
    const search = page.getByLabel('搜索会话、消息或文件');
    await search.fill('路径边界测试成功');
    await page.locator('.tool-group > details[open] .match mark').waitFor();
    await search.fill('GuideController.ts');
    await page.locator('.match mark').filter({ hasText: 'GuideController.ts' }).waitFor();
    assert.equal(await page.locator('.session').count(), 1);
    await button(page, '筛选条件').click();
    assert.equal(await button(page, '已归档').count(), 0);
    assert.deepEqual(await page.locator('.dialog-filters .group b').allTextContents(), [
      '会话创建时间', '会话激活时间', '主工作区', 'Git 仓库', '会话来源', '任务阶段', '运行状态',
    ]);
    await button(page, '应用筛选').click();
    await page.locator('.match mark').filter({ hasText: 'GuideController.ts' }).waitFor();
    await page.locator('.session-body').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '标签与备注' }).click();
    await page.getByLabel('标签，用逗号分隔').fill('测试,同步');
    await button(page, '保存').click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await button(page, '会话操作').click();
    await page.getByRole('menuitem', { name: '导出 Markdown' }).click();
    await page.locator('.preview').getByText(/GuideController/).waitFor();
    const done = page.waitForEvent('download');
    await button(page, '保存预览版').click();
    const download = await done;
    assert.match(await readFile(await download.path(), 'utf8'), /GuideController/);
    await checkViewport(page, 375, 765);

    if (await button(page, '返回会话列表').isVisible()) {
      await button(page, '返回会话列表').click();
    }

    await search.fill('目录');
    await page.locator('.session-body').filter({ hasText: '共享目录' }).first().click();
    await button(page, '更改任务阶段').click();
    await button(page, '计划中').click();
    await page.locator('.phase-btn').getByText('计划中').waitFor();
    await button(page, '关闭提示').click();
    await button(page, '返回会话列表').click();
    await search.fill('');
    await page.locator('.session').nth(8).waitFor();
    await page.screenshot({ path: '.sandbox/compact.png' });
    await page.locator('.session-body').first().click();
    await button(page, '返回会话列表').waitFor();
    await page.locator('.conversation .marker').getByText('第 2 轮 · 已完成 → 计划中').waitFor();
    await page.screenshot({ path: '.sandbox/detail.png' });
    await checkViewport(page, 320, 620);
    await button(page, '返回会话列表').click();
    await button(page, '设置与同步').click();
    await page.getByText('目录映射').waitFor();
    await button(page, '关闭').click();
    assert.deepEqual(errors, []);
    console.log('Wide and narrow, cross-workspace, highlight, edit, export, phase and directory mapping passed');
  } catch (error) {
    console.log('browser errors', errors.slice(0, 5));
    await page.screenshot({ path: '.sandbox/ui-failed.png' });
    throw error;
  } finally {
    await page.close();
  }
}

await mkdir('.sandbox', { recursive: true });
const { child, url } = await launch();
const browser = await openBrowser();

try {
  const missing = await api(url, 'list_projects', {}, { Authorization: '' });
  const fake = await api(url, 'list_projects', {}, { Origin: 'https://example.invalid' });
  assert.equal(missing.status, 401);
  assert.equal(fake.status, 403);
  assert.equal((await api(url, 'list_projects')).status, 200);
  await smoke(browser, url);
} finally {
  await browser.close();
  await shutdown(child);
}
