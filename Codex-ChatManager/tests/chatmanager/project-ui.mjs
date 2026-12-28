import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './fixture.mjs';
import { EditorTest, PanelTest, button, commit } from './embedded.mjs';
import { git, setup } from './project-fixture.mjs';

function checkWidth(element) {

  return element.scrollWidth - element.clientWidth;
}

async function snapshot(host, root, name) {

  const dialog = host.frame.getByRole('dialog', { name: '项目代码与 Git', exact: true });
  assert.ok(await dialog.evaluate(checkWidth) <= 2, name + ' 有横向溢出');
  await host.page.screenshot({ path: join(root, name + '.png') });
}

async function tree(frame) {

  const sidebar = frame.locator('.cm-tree');

  if (!await sidebar.isVisible()) {
    await frame.getByTitle('需求列表', { exact: true }).click();
  }

  return sidebar;
}

async function openProject(frame) {

  await button(frame, '项目代码与 Git').click();
  const dialog = frame.getByRole('dialog', { name: '项目代码与 Git' });
  await dialog.waitFor();
  return dialog;
}

async function newBook(frame) {

  const sidebar = await tree(frame);
  await button(sidebar, '新建需求').click();
  await frame.getByLabel('需求名称').fill('项目访问验收');
  await frame.getByLabel('需求说明').fill('仅在临时仓库测试。');
  await commit(frame, '创建需求');
  await frame.locator('.cm-heading h1').filter({ hasText: '需求讨论' }).waitFor();
}

async function newStage(frame, name) {

  await frame.getByTitle('新建会话', { exact: true }).click();
  await button(frame.locator('.cm-main'), '新建' + name + '会话').click();
  await frame.getByLabel('会话名称').fill(name + '验收');
  await commit(frame, '创建会话');
  await frame.locator('.cm-heading h1').filter({ hasText: name + '验收' }).waitFor();
}

async function browse(frame) {

  const dialog = await openProject(frame);
  await button(dialog, 'src/').click();
  await button(dialog, 'src/a.mjs').click();
  await dialog.getByText(/87654/u).first().waitFor();
  await button(dialog, '引用到会话').click();
  const input = frame.getByLabel('会话消息输入');
  assert.match(await input.inputValue(), /87654/u);
  await input.fill('');
  await openProject(frame);
  await button(dialog, 'Git').click();
  await dialog.getByText(/当前分支 · main/u).waitFor();
  assert.equal(await button(dialog, '预览提交').count(), 0);
  assert.equal(await button(dialog, '编译与测试').count(), 0);
  await button(dialog, '关闭对话框').click();
}

async function navigateSource(host, location, name) {

  const dialog = await openProject(host.frame);
  const keyword = dialog.getByLabel('关键词');
  const path = dialog.getByLabel('项目相对路径');
  const first = dialog.getByLabel('起始行');
  const hit = button(dialog, 'src/示例 文件.txt:5');
  const output = dialog.locator('pre');
  await keyword.fill('查找第五行');
  await button(dialog, '搜代码').click();
  await hit.waitFor();
  await snapshot(host, location.root, name + '-search');
  await hit.click();
  await output.filter({ hasText: '5  查找第五行' }).waitFor();
  assert.equal(await first.inputValue(), '5');
  assert.equal(await path.inputValue(), 'src/示例 文件.txt');
  await button(dialog, '下一段 · 第 185 行').click();
  await output.filter({ hasText: '最后一行' }).waitFor();
  assert.equal(await first.inputValue(), '185');
  assert.equal(await button(dialog, '下一段 · 第 185 行').count(), 0);
  await button(dialog, '上一段').click();
  await output.filter({ hasText: '查找第五行' }).waitFor();
  assert.equal(await first.inputValue(), '5');
  await snapshot(host, location.root, name + '-page');
  await first.fill('0');
  await button(dialog, '读取文件').click();
  await dialog.getByRole('alert').filter({ hasText: '起始行' }).waitFor();
  await keyword.fill('尚未提交的其他查询');
  await button(dialog, '返回搜索结果').click();
  await hit.waitFor();
  assert.equal(await path.inputValue(), '');
  assert.equal(await keyword.inputValue(), '查找第五行');
  await hit.click();
  await keyword.fill('最后一行');
  await button(dialog, '搜代码').click();
  await button(dialog, 'src/示例 文件.txt:185').click();
  await output.filter({ hasText: '最后一行' }).waitFor();
  await button(dialog, '引用到会话').click();
  const input = host.frame.getByLabel('会话消息输入');
  assert.match(await input.inputValue(), /185  最后一行/u);
  await input.fill('');
  console.log('PASS ·', name, 'search, jump, next, back, return, file-only search and citation');
}

async function checks(panel, root) {

  const dialog = await openProject(panel.frame);
  await button(dialog, '编译与测试').click();
  await button(dialog, '预览编译').click();
  await button(dialog, '确认编译').click();
  await dialog.locator('.cm-record').getByText(/成功/u).first().waitFor();
  await dialog.getByText(/退出码 0/u).waitFor();
  await button(dialog, '编译与测试').click();
  const test = dialog.locator('.cm-project-card').filter({ hasText: 'node --test sample.test.mjs' });
  await button(test, '预览测试').click();
  await button(dialog, '确认测试').click();
  await dialog.locator('.cm-record').first().getByText(/pass 1/u).waitFor();
  await snapshot(panel, root, 'project-tests');
  await button(dialog, '关闭对话框').click();
  console.log('PASS · Codex app bridge npm checks and live output');
}

async function jumpToExecution(frame) {

  const sidebar = await tree(frame);
  const item = sidebar.locator('.cm-book-main').filter({ hasText: '项目访问验收' });
  await item.waitFor();

  if (await item.getAttribute('aria-expanded') !== 'true') {
    await item.click();
  }

  await sidebar.locator('.node-link').filter({ hasText: '执行验收' }).click();
  await frame.locator('.cm-heading h1').filter({ hasText: '执行验收' }).waitFor();
}

async function commitFile(editor, location) {

  await jumpToExecution(editor.frame);
  await navigateSource(editor, location, 'vscode');
  const dialog = await openProject(editor.frame);
  await button(dialog, '运行记录').click();
  await dialog.locator('.cm-record').first().getByText(/pass 1/u).waitFor();
  await button(dialog, 'Git').click();
  await dialog.getByLabel('一 文件.txt').check();
  await dialog.getByLabel('提交说明').fill('selected only');
  await button(dialog, '预览提交').click();
  await button(dialog, '确认提交').waitFor();
  await button(dialog, '取消').click();
  assert.equal(await dialog.getByLabel('提交说明').inputValue(), 'selected only');
  assert.ok(await dialog.getByLabel('一 文件.txt').isChecked());
  await button(dialog, '预览提交').click();
  await button(dialog, '确认提交').waitFor();
  assert.equal(git(location.alpha, 'log', '-1', '--format=%s'), 'fixture-only');
  await snapshot(editor, location.root, 'project-commit');
  await button(dialog, '确认提交').click();
  const record = dialog.locator('.cm-record').first();
  await record.getByText(/提交到 main.*成功/u).waitFor();
  assert.equal(git(location.alpha, 'log', '-1', '--format=%s'), 'selected only');
  assert.equal(git(location.alpha, 'diff', '--cached', '--name-only'), 'other.txt');
  await button(dialog, '关闭对话框').click();
  console.log('PASS · native VS Code webview cross-client records and selective commit');
}

async function push(panel, location, origin) {

  const dialog = await openProject(panel.frame);
  await button(dialog, 'Git').click();
  await button(dialog, '推送已提交的版本').click();
  await dialog.getByLabel('目标分支').fill('only-local');
  await button(dialog, '预览推送').click();
  await button(dialog, '确认推送').waitFor();
  assert.equal(git(origin, 'branch', '--list'), '');
  await panel.page.setViewportSize({ width: 355, height: 660 });
  await snapshot(panel, location.root, 'project-push');
  await button(dialog, '确认推送').click();
  await dialog.locator('.cm-record').first().getByText(/推送 main.*成功/u).waitFor();
  assert.equal(git(origin, 'rev-parse', 'refs/heads/only-local'), git(location.alpha, 'rev-parse', 'HEAD'));
  await button(dialog, '关闭对话框').click();
  console.log('PASS · narrow panel separate push approval to isolated local bare repository');
}

async function verifyClients() {

  const location = await fixture();
  const origin = setup(location);
  const rows = Array(185).fill('示例内容');
  rows[4] = '查找第五行';
  rows[184] = '最后一行';
  await writeFile(join(location.alpha, 'src/示例 文件.txt'), rows.join('\n'));
  const editor = new EditorTest();
  const panel = new PanelTest();

  try {
    await editor.open(location);
    await panel.open(location);
    const left = await editor.frame.getByTestId('service').textContent();
    const right = await panel.frame.getByTestId('service').textContent();
    assert.equal(left, right);
    await newBook(panel.frame);
    await browse(panel.frame);
    await panel.page.setViewportSize({ width: 355, height: 660 });
    await navigateSource(panel, location, 'narrow');
    await panel.page.setViewportSize({ width: 1300, height: 925 });
    await newStage(panel.frame, '计划');
    await browse(panel.frame);
    console.log('PASS · discussion and plan read code, quote, inspect Git, cannot publish');

    await newStage(panel.frame, '执行');
    await checks(panel, location.root);
    await commitFile(editor, location);
    await push(panel, location, origin);
  } catch (error) {
    for (const host of [editor, panel]) {
      if (host.page) {
        const key = host === editor ? 'editor' : 'panel';
        await host.page.screenshot({ path: join(location.root, key + '-error.png') });
      }
    }

    throw error;
  } finally {
    await panel.close();
    await editor.close();
  }
}

await verifyClients();
