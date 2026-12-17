import { strict as assert } from 'node:assert';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { CodexRpc } from '../packages/codex-client/rpc.ts';

const home = resolve(process.env.HUB_TEST_HOME || '.sandbox/codex');
const workspace = resolve('.sandbox/test-project');
const binary = process.env.HUB_CODEX_BIN || 'codex.exe';
await mkdir(workspace, { recursive: true });
process.env.CODEX_HUB_DATA = resolve('.sandbox/probe-data');

async function verifyPlugin() {

  const client = new CodexRpc(binary, home, workspace);

  try {
    const info = await client.initialize();
    console.log('App Server', info.userAgent);

    const start = await client.request('thread/start', {
      cwd: workspace, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only',
    });
    const threadId = start.thread.id;
    const catalog = await client.request('mcpServerStatus/list', { threadId, limit: 100 });
    let plugin;

    for (const server of catalog.data) {
      if (server.name.includes('codex-hub')) {
        plugin = server;
      }
    }

    assert.ok(plugin, 'Codex 未发现插件工具');
    console.log('tools', plugin.name, Object.keys(plugin.tools), plugin.toolsError);
    const params = { threadId, server: plugin.name };
    const result = await client.request('mcpServer/tool/call', { ...params, tool: 'hub_health', arguments: {} });

    assert.equal(result.structuredContent.ok, true);
    console.log('hub_health', result.structuredContent);
    const path = process.platform === 'win32' ? home.replaceAll('\\', '/').toLowerCase() : home;
    const expectedSource = createHash('sha256').update(path).digest('hex').slice(0, 24);

    if (result.structuredContent.source) {
      assert.equal(expectedSource, result.structuredContent.source);
      console.log('Isolated CODEX_HOME verified');
    }
    const meta = plugin.tools.open_hub._meta;
    assert.deepEqual(meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }]);

    if (result.structuredContent.version === '0.3.0') {
      for (const name of ['local_send', 'local_state', 'local_stop', 'local_window']) {
        assert.deepEqual(plugin.tools[name]._meta.ui.visibility, ['app']);
      }
    }

    const response = await client.request('mcpServer/resource/read', { ...params, uri: meta.ui.resourceUri });
    const page = response.contents[0];
    assert.match(page.text, /<title>Codex Hub/);
    assert.equal(page.mimeType, 'text/html;profile=mcp-app');
    await writeFile(resolve('.sandbox/installed.html'), page.text);
    console.log('App resource', page.uri, page.text.length);
  } finally {
    await client.close();
  }
}

await verifyPlugin();
await verifyPlugin();
