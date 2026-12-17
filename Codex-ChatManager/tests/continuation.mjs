import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CodexRpc } from '../packages/codex-client/rpc.ts';
import { TestProvider } from './provider.mjs';
import { openBrowser, pasteImage } from './edge.mjs';
import { api, launch, shutdown } from './service.mjs';

const bEmbedded = process.argv.includes('--embedded');
const server = resolve(process.env.HUB_SERVER || 'plugins/codex-hub/runtime/server.cjs');
const home = await mkdtemp(resolve('.sandbox/continue-'));
const cwd = join(home, 'Shared');
await mkdir(cwd);
const provider = new TestProvider();
await provider.start(home);
const env = { CODEX_HOME: home, CODEX_HUB_DATA: join(home, 'hub'), HUB_FILES_ONLY: '0' };
const binary = process.env.HUB_CODEX_BIN || 'codex.exe';
const client = new Client({ name: 'codex-hub-ui-test', version: '1' });
const browser = await openBrowser();
const page = await browser.newPage({ viewport: { width: 1360, height: 840 }, colorScheme: 'dark' });
// 将两个测试客户端与启动测试的桌面端来源隔离。
process.env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE = 'codex_vscode';
const original = new CodexRpc(process.env.HUB_EDITOR_BIN || binary, home, cwd);
process.env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE = 'codex_hub';
const completed = Promise.withResolvers();
const pending = Promise.withResolvers();
const errors = [];
let web;
let scope = page;

function observe(event) {

  if (event.method === 'turn/completed') {
    completed.resolve(event.params.turn);
  } else if (event.method === 'item/commandExecution/requestApproval') {
    pending.resolve(event);
  } else if (event.id !== undefined) {
    original.refuse(event.id);
  }
}

function pageError(error) {

  errors.push(error.message);
}

function failTimeout() {

  throw new Error('外部会话续接验证超时');
}

async function prepare() {

  original.on('message', observe);
  await original.initialize('codex_vscode');
  const result = await original.request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'on-request' });
  assert.equal(result.modelProvider, 'testlocal');
  const id = result.thread.id;
  provider.bApproval = true;
  const input = [{ type: 'text', text: provider.marker, text_elements: [] }];
  await original.request('turn/start', { threadId: id, input });
  const prompt = await pending.promise;
  return { id, prompt };
}

async function forward(params) {

  return client.callTool(params);
}

async function readApp() {

  const data = await client.readResource({ uri: 'ui://codex-hub/sessions.html' });
  return data.contents[0].text;
}

async function fixture(route) {

  const body = '<body style="margin:0"><iframe id="hub" style="border:0;width:100%;height:100vh" sandbox="allow-scripts allow-downloads"></iframe></body>';
  await route.fulfill({ status: 200, contentType: 'text/html', body });
}

async function connect() {

  if (bEmbedded) {
    const transport = new StdioClientTransport({ command: process.execPath, args: [server], env: { ...env, HUB_CODEX_BIN: binary } });
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = [];

    for (const tool of tools) {
      if (tool.name.startsWith('local_')) {
        assert.deepEqual(tool._meta.ui.visibility, ['app']);
        names.push(tool.name);
      }
    }

    assert.ok(names.includes('local_send'));
    assert.ok(names.includes('local_window'));
  } else {
    web = await launch(false, env);
  }
}

async function openPanel() {

  if (bEmbedded) {
    const host = await build({ entryPoints: ['tests/embed-host.mjs'], bundle: true, platform: 'browser', write: false });
    await page.exposeFunction('forwardToServer', forward);
    await page.exposeFunction('readApp', readApp);
    await page.route('https://hub.localhost/**', fixture);
    await page.goto('https://hub.localhost/');
    await page.addScriptTag({ content: host.outputFiles[0].text });
    scope = page.frameLocator('#hub');
    await button('在独立窗口打开').waitFor();
  } else {
    await page.goto(web.url);
  }
}

function button(name) {

  return scope.getByRole('button', { name, exact: true });
}

async function call(name, args = {}) {

  let data;

  if (bEmbedded) {
    const result = await client.callTool({ name, arguments: args });
    data = result.structuredContent;
  } else {
    const response = await api(web.url, name, args);
    data = await response.json();
  }

  return data;
}

async function verifyBusyThread(id, prompt) {

  await call('hub_sync');
  const before = provider.requests;
  const attempt = await call('local_send', { id, message: 'Hub-continue-blocked', mode: 'start', requestId: randomUUID(), bResume: true });
  assert.ok(attempt.error, '正在进行的外部任务应拒绝续接');
  assert.equal(provider.requests, before);
  console.log('Busy original protected', attempt.error);
  original.answer(prompt.id, { decision: 'decline' });
  assert.equal((await completed.promise).status, 'completed');
  await original.close();
  await call('hub_sync');
}

async function pictureWidth(element) {

  await element.decode();
  return element.naturalWidth;
}

async function verifyInput(id, label) {

  const before = await call('get_session', { id });
  assert.equal(before.session.source, 'VS Code');
  const editor = scope.locator('.cm-content');
  await button('发送').waitFor();
  await button('连接原会话').waitFor();
  const state = await call('local_state', { id });
  assert.equal(state.bOwned, false);
  assert.equal(state.bRecoverable, true);
  await editor.click();
  await page.keyboard.insertText('Hub-continue');
  await editor.evaluate(pasteImage, true);
  await scope.locator('.thumb').waitFor();
  await page.screenshot({ path: '.sandbox/' + label + '-paste.png' });
  provider.latency = 2400;
  const count = provider.requests;
  await editor.press('Enter');
  await button('停止').waitFor();
  await scope.locator('.output').getByText(/已读取/).waitFor();
  assert.equal(provider.requests, count + 1);
  assert.equal(provider.bSawImage, true);
  assert.equal(provider.bSawFollowup, true);
  assert.equal(provider.bRecovered, true);
  const busy = await call('local_release', { id });
  assert.match(busy.error, /运行/);
  await button('发送').waitFor();
  await call('hub_sync');
  const history = await call('get_session', { id });
  assert.equal(history.session.id, id);
  assert.equal(history.session.source, before.session.source);
  assert.equal(history.session.phase, before.session.phase);
  assert.match(JSON.stringify(history.messages), /Hub-continue/);
  assert.equal((await call('list_sessions')).total, 1);
  assert.equal(await scope.locator('.thumb').count(), 0);
  const image = scope.getByAltText('会话图片');
  await image.waitFor();
  assert.equal(await image.evaluate(pictureWidth), 580);
  assert.ok((await scope.locator('.log').innerText()).length < 5000);
  await page.screenshot({ path: '.sandbox/' + label + '-sent.png' });
  console.log(label, 'same thread, prior marker, source, phase and received image verified');
}

async function verifyControl(id) {

  const editor = scope.locator('.cm-content');
  provider.latency = 0;
  provider.bApproval = true;
  await editor.click();
  await page.keyboard.insertText('审批');
  await button('发送').click();
  await button('拒绝').waitFor();
  await scope.locator('.selected .r-approval').waitFor();
  await button('拒绝').click();
  await button('发送').waitFor();
  provider.latency = 5000;
  await editor.click();
  await page.keyboard.insertText('停止测试');
  await button('发送').click();
  await button('停止').click();
  await scope.locator('.selected .r-terminated').waitFor();
  assert.equal((await call('local_state', { id })).runtime, 'terminated');
  await button('断开会话').click();
  await button('连接原会话').waitFor();
  assert.equal((await call('local_state', { id })).bOwned, false);
  await button('连接原会话').click();
  await button('断开会话').waitFor();
  assert.equal((await call('local_state', { id })).bOwned, true);
}

const timeout = setTimeout(failTimeout, 85000);
const label = bEmbedded ? 'embedded' : 'standalone';
page.setDefaultTimeout(15000);
page.on('pageerror', pageError);

try {
  const { id, prompt } = await prepare();
  await connect();
  await verifyBusyThread(id, prompt);
  await openPanel();
  await verifyInput(id, label);
  await verifyControl(id);
  assert.deepEqual(errors, []);
  console.log(label, 'approval and interrupt verified');
} catch (error) {
  console.log(label, 'requests', provider.requests, 'errors', errors);
  await delay(200);
  await page.screenshot({ path: '.sandbox/' + label + '-continue-failure.png' });
  throw error;
} finally {
  clearTimeout(timeout);
  await original.close();
  await browser.close();

  if (web) {
    await shutdown(web.child);
  } else {
    await client.close();
  }

  provider.close();
}
