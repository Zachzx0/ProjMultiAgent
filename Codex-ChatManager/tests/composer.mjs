import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { openBrowser, pasteImage } from './edge.mjs';
import { TestProvider } from './provider.mjs';
import { launch, shutdown } from './service.mjs';

await mkdir('.sandbox', { recursive: true });
const home = await mkdtemp(resolve('.sandbox/input-'));
const workspace = join(home, 'Shared');
await mkdir(workspace);
const provider = new TestProvider();
await provider.start(home);
const service = await launch(false, { CODEX_HOME: home, CODEX_HUB_DATA: join(home, 'hub') });
const browser = await openBrowser();
const page = await browser.newPage({ viewport: { width: 1260, height: 850 } });
const errors = [];

async function delaySend(gate, route) {

  if (route.request().postDataJSON().name === 'local_send') {
    await gate.promise;
  }

  await route.continue();
}

function pageError(error) {

  errors.push(error.message);
}

function button(name) {

  return page.getByRole('button', { name, exact: true });
}

function composition(element) {

  const keyboard = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
  element.dispatchEvent(keyboard);
}

page.on('pageerror', pageError);
page.setDefaultTimeout(12000);

try {
  await page.goto(service.url);
  await button('新建会话').click();
  await page.getByLabel('工作目录', { exact: true }).fill(workspace);
  await page.getByLabel('会话名称').fill('输入验证');
  await button('创建会话').click();
  await button('发送').waitFor();
  const permission = page.getByLabel('审批权限', { exact: true });
  assert.equal(await permission.inputValue(), 'read');
  await permission.selectOption('full');
  await page.locator('.permission-warning').waitFor();
  await permission.selectOption('write');
  assert.equal(await page.locator('.permission-warning').count(), 0);
  await permission.selectOption('read');
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.insertText(provider.marker);
  await editor.evaluate(composition);
  await editor.press('Shift+Enter');
  await page.keyboard.insertText('第二行');
  assert.equal(await page.locator('.cm-line').count(), 2);
  assert.equal(provider.requests, 0);

  await page.locator('input[type=file]').setInputFiles({ name: 'GuideController.ts', mimeType: 'text/plain', buffer: Buffer.from('const fixture = 1;') });
  await page.getByText('GuideController.ts', { exact: true }).click();
  await page.getByText('const fixture = 1;', { exact: true }).waitFor();
  await button('移除 GuideController.ts').click();
  await editor.evaluate(pasteImage);
  await button('移除 paste.png').click();
  await button('/ 命令').click();
  await page.getByText('可引用的 MCP 工具', { exact: false }).waitFor();
  await button('/ 命令').click();
  await page.getByLabel('计划模式').waitFor();
  await page.screenshot({ path: '.sandbox/composer.png' });
  provider.latency = 1000;
  const gate = Promise.withResolvers();
  await page.route('**/api', delaySend.bind(null, gate));
  await editor.press('Enter');
  await page.locator('.outgoing').filter({ hasText: provider.marker }).waitFor();
  assert.equal(provider.requests, 0);
  gate.resolve();
  await button('停止').waitFor();
  await page.locator('.output').getByText(/已读取/).waitFor();
  await button('发送').waitFor();
  assert.equal(provider.requests, 1);
  await page.locator('.assistant .markdown').getByText(/已读取/).waitFor();
  await page.locator('.outgoing, .live .output').first().waitFor({ state: 'hidden' });
  provider.bApproval = true;
  provider.latency = 0;
  await editor.click();
  await page.keyboard.insertText('请审批');
  await button('发送').click();
  await button('拒绝').waitFor();
  await page.screenshot({ path: '.sandbox/approval.png' });
  await button('拒绝').click();
  await button('发送').waitFor();
  assert.deepEqual(errors, []);
  console.log('IME, newline, references, paste, tools, send, stream and approval UI passed');
} catch (error) {
  console.log('composer errors', errors, provider.requests);
  await page.screenshot({ path: '.sandbox/composer-failed.png' });
  throw error;
} finally {
  await browser.close();
  await shutdown(service.child);
  provider.close();
}
