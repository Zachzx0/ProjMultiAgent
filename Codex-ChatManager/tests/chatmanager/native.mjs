import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CodexRpc } from '../../packages/codex-client/rpc.ts';
import { desktopBinary } from '../../packages/chatmanager/desktop-binary.ts';
import { runtime } from './fixture.mjs';

const bin = process.env.CHATMANAGER_CODEX_BIN || desktopBinary();
assert.ok(bin, '请用 CHATMANAGER_CODEX_BIN 指向 Codex 桌面安装目录中随附的 codex.exe。');
const source = resolve('dist/chatmanager/marketplace');
const pluginId = 'chatmanager@chatmanager-local';
const server = 'chatmanager';
const uri = 'ui://chatmanager/workspace.html';

function cli(profile, ...args) {

  return execFileSync(bin, args, {
    cwd: profile, env: { ...process.env, CODEX_HOME: profile }, encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
}

async function install(profile, root, home, bDefault) {

  const isolated = join(root, 'marketplace');
  console.log(cli(profile, '--version').trim());

  if (!bDefault) {
    // 原生宿主只传递指定的环境变量。仅在隔离副本中固定测试数据目录。
    await cp(source, isolated, { recursive: true });
    const path = join(isolated, 'plugins/chatmanager/mcp.json');
    const config = JSON.parse(await readFile(path, 'utf8'));
    config.mcpServers.chatmanager.env = { CHATMANAGER_HOME: home };
    await writeFile(path, JSON.stringify(config));
  }

  cli(profile, 'plugin', 'marketplace', 'add', bDefault ? source : isolated);
  cli(profile, 'plugin', 'add', pluginId);
  const list = JSON.parse(cli(profile, 'plugin', 'list', '--marketplace', 'chatmanager-local', '--json'));
  assert.equal(list.installed.length, 1);
  assert.equal(list.installed[0].pluginId, pluginId);
  assert.equal(list.installed[0].enabled, true);
  const manifest = JSON.parse(await readFile(join(source, 'plugins/chatmanager/plugin.json'), 'utf8'));
  assert.equal(list.installed[0].version, manifest.version);
  console.log('PASS isolated install', pluginId, list.installed[0].version);
}

async function expectTools(rpc, scope) {

  const deadline = Date.now() + 25000;
  let status;

  do {
    const catalog = await rpc.request('mcpServerStatus/list', { ...scope, serverName: server }, 25000);
    status = catalog.data[0];

    if (status && status.tools.open_chatmanager) {
      break;
    }

    await delay(350);
  } while (Date.now() < deadline);

  assert.ok(status, '桌面端没有注册 ChatManager');
  assert.equal(status.pluginId, pluginId);
  assert.ok(status.tools.open_chatmanager, status.toolsError ?? '未发现面板入口');
  const meta = status.tools.open_chatmanager._meta;
  assert.deepEqual(meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }]);
  assert.equal(meta.ui.resourceUri, uri);
  assert.deepEqual(status.tools.chatmanager_panel._meta.ui.visibility, ['app']);
  console.log('PASS native plugin catalog', Object.keys(scope), Object.keys(status.tools));
  return status.tools;
}

async function verifyResource(rpc, scope) {

  const { contents } = await rpc.request('mcpServer/resource/read', { ...scope, server, uri });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  const html = await readFile(join(runtime, 'index.html'), 'utf8');
  assert.equal(contents[0].text === html, true, '返回的面板与构建产物不同');
  console.log('PASS native resource', Object.keys(scope), html.length, 'characters');
}

class DesktopRuntime {
  rpc;

  threadId;

  tools;

  constructor(rpc, threadId, tools) {

    this.rpc = rpc;
    this.threadId = threadId;
    this.tools = tools;
  }

  listTools() {

    return { tools: [this.tools.open_chatmanager, this.tools.chatmanager_panel] };
  }

  async readResource(input) {

    return this.rpc.request('mcpServer/resource/read', { threadId: this.threadId, server, uri: input.uri });
  }

  async callTool(request) {

    return this.rpc.request('mcpServer/tool/call', {
      threadId: this.threadId, server, tool: request.name, arguments: request.arguments,
    });
  }

  async close() {

    await this.rpc.close();
  }
}

export async function connectNative(root, alpha, home, provider, bDefault = false) {

  const profile = join(root, 'codex');
  await mkdir(profile);

  if (provider) {
    await provider.start(profile);
  }

  await install(profile, root, home, bDefault);

  if (bDefault) {
    delete process.env.CHATMANAGER_HOME;
  }

  const rpc = new CodexRpc(bin, profile, alpha);
  let client;

  try {
    await rpc.initialize('chatmanager_verification');
    await expectTools(rpc, {});
    await verifyResource(rpc, {});

    const options = { ephemeral: true, cwd: alpha, sandbox: 'read-only', useSearchMcp: false };
    const session = await rpc.request('thread/start', options, 25000);

    if (provider) {
      assert.equal(session.modelProvider, 'testlocal', '本机模拟响应服务未启用，禁止启动对话。');
    }

    const threadId = session.thread.id;
    const tools = await expectTools(rpc, { threadId });
    await verifyResource(rpc, { threadId });
    client = new DesktopRuntime(rpc, threadId, tools);
  } catch (error) {
    await rpc.close();
    throw error;
  }

  return client;
}
