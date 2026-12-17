import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openBrowser } from './edge.mjs';
import { checkTheme } from './theme-checks.mjs';

const server = resolve(process.env.HUB_SERVER || 'plugins/codex-hub/runtime/server.cjs');
const client = new Client({ name: 'codex-hub-iframe', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [server, '--demo'] });
const browser = await openBrowser();
const messages = [];

async function readApp() {

  const resource = await client.readResource({ uri: 'ui://codex-hub/sessions.html' });
  return resource.contents[0].text;
}

async function forwardToServer(params) {

  return client.callTool(params);
}

function collect(entry) {

  if (entry.type() === 'error') {
    messages.push(entry.text().slice(0, 250));
  }
}

function failure(error) {

  messages.push(error.message);
}

async function fixture(route) {

  const body = '<body style="margin:0"><iframe style="border:0;width:100%;height:100vh" id="hub" sandbox="allow-scripts allow-downloads"></iframe></body>';
  await route.fulfill({ status: 200, contentType: 'text/html', body });
}

function changeContext(context) {

  window.setHubContext(context);
}

async function checkHostTheme(page, frame) {

  const surfaces = ['.brand h1', '.identity h2', '.assistant .markdown', '.tool summary', '.compose .cm-content'];
  await checkTheme(frame, 'dark', surfaces);
  await page.evaluate(changeContext, { theme: 'light' });
  await checkTheme(frame, 'light', surfaces);
  await page.evaluate(changeContext, { theme: 'dark' });
  await checkTheme(frame, 'dark', surfaces);

  await frame.getByRole('button', { name: '设置与同步' }).click();
  const select = frame.getByLabel('外观');
  await select.selectOption('light');
  await page.evaluate(changeContext, { theme: 'dark', locale: 'zh-CN' });
  await checkTheme(frame, 'light', ['.appearance select', '.dialog h2']);
  await select.selectOption('auto');
  await checkTheme(frame, 'dark', surfaces);
  await frame.getByRole('button', { name: '关闭', exact: true }).click();
}

try {
  await client.connect(transport);
  const host = await build({ entryPoints: ['tests/embed-host.mjs'], bundle: true, platform: 'browser', write: false });
  const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  page.on('console', collect);
  page.on('pageerror', failure);
  await page.exposeFunction('forwardToServer', forwardToServer);
  await page.exposeFunction('readApp', readApp);
  await page.route('https://hub.localhost/**', fixture);
  await page.goto('https://hub.localhost/');
  await page.addScriptTag({ content: host.outputFiles[0].text });
  const frame = page.frameLocator('#hub');
  await frame.getByRole('heading', { name: '共享目录的会话同步' }).waitFor();
  await checkHostTheme(page, frame);
  await page.evaluate(changeContext, { theme: 'dark', safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 98 } });
  const box = await frame.locator('.app').boundingBox();
  assert.ok(box.y + box.height <= page.viewportSize().height - 98);
  await frame.getByRole('button', { name: '在独立窗口打开' }).waitFor();
  await frame.getByRole('button', { name: '更改任务阶段' }).click();
  await frame.getByRole('button', { name: '已完成', exact: true }).click();
  await frame.locator('.phase-btn').getByText('已完成').waitFor();
  await page.setViewportSize({ width: 360, height: 720 });
  await frame.getByLabel('搜索会话、消息或文件').fill('GuideController.ts');
  await frame.locator('.count').filter({ hasText: /^1$/ }).waitFor();
  await frame.locator('.session-body').first().click();
  await frame.locator('.match mark').waitFor();
  const result = await client.callTool({ name: 'get_status_history', arguments: { id: 'example-0' } });
  assert.equal(result.structuredContent.history.at(-1).phase, 'Completed');
  assert.deepEqual(messages, []);
  console.log('SDK AppBridge in sandboxed frame, stdio server, full and compact modes passed');
} catch (error) {
  console.log(messages);
  throw error;
} finally {
  await browser.close();
  await client.close();
}
