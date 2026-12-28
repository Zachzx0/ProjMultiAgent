import { strict as assert } from 'node:assert';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { openBrowser } from '../edge.mjs';
import { desktop, fixture, resource } from './fixture.mjs';

const { root, home, alpha } = await fixture();
const client = await desktop(home, [alpha]);
const errors = [];

function button(owner, name) {

  return owner.getByRole('button', { name, exact: true });
}

async function commit(frame, name) {

  const dialog = frame.getByRole('dialog');
  await button(dialog, name).click();
  await dialog.waitFor({ state: 'hidden' });
}

function capture(error) {

  errors.push(String(error));
}

async function hostPage(route) {

  await route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<body style="margin:0"><iframe id="panel" sandbox="allow-scripts" style="width:100%;height:100vh;border:0"></iframe></body>',
  });
}

async function openProjects(page) {

  const bridge = await build({
    entryPoints: ['tests/chatmanager/app-bridge.mjs'], bundle: true, write: false, format: 'iife',
  });
  page.setDefaultTimeout(10000);
  page.on('pageerror', capture);
  await page.exposeFunction('forwardToDesktop', client.callTool.bind(client));
  await page.exposeFunction('chatmanagerHtml', resource.bind(null, client));
  await page.route('https://chatmanager.localhost/**', hostPage);
  await page.goto('https://chatmanager.localhost/');
  await page.addScriptTag({ content: bridge.outputFiles[0].text });

  return page.frameLocator('#panel');
}

async function standalone(frame) {

  await button(frame, '新建项目').click();
  const dialog = frame.getByRole('dialog');
  assert.ok(await button(dialog, '创建并打开').isDisabled());
  await dialog.getByLabel('项目名称').fill('构思');
  assert.equal(await dialog.locator('[name="folderPath"]').count(), 0);
  await commit(frame, '创建并打开');

  await frame.locator('.cm-tree-top .primary').click();
  await frame.getByLabel('需求名称').fill('保留讨论');
  await commit(frame, '创建需求');
  const input = frame.getByLabel('会话消息输入');
  await input.fill('升级前的记录');
  await input.press('Enter');
  await frame.locator('.cm-balloon').filter({ hasText: '升级前的记录' }).waitFor();
  assert.equal(await button(frame, '项目代码与 Git').count(), 0);
  assert.equal(await frame.getByTitle('引用 Codex 历史').count(), 0);

  await frame.getByTitle('新建会话', { exact: true }).click();
  await button(frame, '新建计划会话').click();
  await frame.getByLabel('会话名称').fill('待办');
  await commit(frame, '创建会话');
  await button(frame, '添加任务').click();
  await frame.getByLabel('任务内容').fill('整理资料');
  assert.equal(await frame.getByLabel('预计文件范围').count(), 0);
  await commit(frame, '保存任务');
  await button(frame, '确认计划').waitFor();
  assert.equal(await button(frame, '执行').count(), 0);
  await input.fill('保留输入草稿');
}

async function upgrade(frame) {

  const upgradeButton = button(frame, '升级为目录项目');
  await upgradeButton.click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByText(/不能恢复为独立项目/u).waitFor();
  assert.ok(await button(dialog, '确认授权并升级').isDisabled());
  await commit(frame, '取消');
  await upgradeButton.click();
  await dialog.getByLabel('已有文件夹的绝对路径').fill('relative');
  await button(dialog, '确认授权并升级').click();
  await dialog.getByRole('alert').waitFor();
  await dialog.getByLabel('已有文件夹的绝对路径').fill(alpha);
  await commit(frame, '确认授权并升级');

  await frame.getByTitle('全部展开').click();
  await frame.locator('.node-link[title="待办"]').click();
  await button(frame, '项目代码与 Git').waitFor();
  await button(frame, '执行').waitFor();
  assert.equal(await upgradeButton.count(), 0);
  assert.equal(await frame.getByLabel('会话消息输入').inputValue(), '保留输入草稿');
  await frame.locator('.cm-side').getByText('整理资料', { exact: true }).waitFor();
}

async function directoryProject(frame, name, mode, path) {

  await button(frame, '切换项目').click();
  await button(frame, '新建项目').click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByLabel('项目名称').fill(name);
  await dialog.getByLabel('项目目录').selectOption(mode);
  await dialog.locator('[name="folderPath"]').fill(path);
  await commit(frame, '授权并创建');
  await frame.locator('.cm-trail').getByText(name, { exact: true }).waitFor();
  assert.equal(await frame.getByText('保留讨论').count(), 0);
}

async function upgradeAcrossWindows(frame, peer) {

  const project = peer.locator('.project').filter({ hasText: '构思' });
  await project.getByText(/待处理 \d+/u).waitFor();
  await project.click();
  await button(peer, '升级为目录项目').waitFor();

  await upgrade(frame);
  await button(peer, '升级为目录项目').waitFor({ state: 'hidden' });
  await peer.getByTitle('全部展开').click();
  await peer.locator('.node-link[title="待办"]').click();
  await button(peer, '项目代码与 Git').waitFor();
  assert.equal(await peer.getByRole('alert').count(), 0);
}

let browser;

try {
  browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1420, height: 930 } });
  const frame = await openProjects(page);
  await standalone(frame);
  const peer = await openProjects(await browser.newPage({ viewport: { width: 1420, height: 930 } }));
  await upgradeAcrossWindows(frame, peer);
  await directoryProject(frame, '同一目录', 'existing', alpha);

  const folder = join(root, '新文件夹');
  await page.setViewportSize({ width: 355, height: 720 });
  await directoryProject(frame, '新目录项目', 'new', folder);
  assert.ok((await stat(folder)).isDirectory());
  await button(frame, '切换项目').click();
  await frame.locator('.project').filter({ hasText: '构思' }).click();
  await page.setViewportSize({ width: 1420, height: 930 });
  await frame.locator('.cm-book-main').filter({ hasText: '保留讨论' }).waitFor();
  await frame.getByTitle('全部展开').click();
  await frame.locator('.node-link').first().click();
  await frame.locator('.cm-balloon').filter({ hasText: '升级前的记录' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS 独立项目、计划任务、单向升级、共享目录、创建目录、窄屏切换和历史保留');
} finally {
  if (browser) {
    await browser.close();
  }

  await client.close();
}
