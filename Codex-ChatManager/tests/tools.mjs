import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const server = resolve(process.env.HUB_SERVER || 'plugins/codex-hub/runtime/server.cjs');
const client = new Client({ name: 'codex-hub-fixture', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [server, '--demo'] });

async function call(name, args = {}) {

  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name + ' ' + JSON.stringify(result.structuredContent));
  return result.structuredContent;
}

try {
  await client.connect(transport);
  const tools = await client.listTools();
  console.log('MCP tools', tools.tools.length);

  for (const tool of tools.tools) {
    if (tool.name.startsWith('local_')) {
      assert.deepEqual(tool._meta.ui.visibility, ['app']);
    }
  }
  const list = await call('list_sessions');
  assert.equal(list.total, 9);
  const { id, version } = list.sessions[0];
  assert.equal((await call('get_session', { id })).session.id, id);
  assert.equal((await call('get_running_sessions')).total, 3);
  assert.equal((await call('list_projects')).workspaces.length, 2);
  const search = await call('search_sessions', { q: 'GuideController.ts' });
  assert.equal(search.sessions[0].anchor, 1);
  const input = { id, phase: 'Completed', expectedVersion: version, requestId: 'new-phase' };
  assert.deepEqual(await call('set_session_status', input), await call('set_session_status', input));
  const invalid = await client.callTool({ name: 'set_session_status', arguments: { ...input, requestId: 'duplicate' } });
  assert.equal(invalid.structuredContent.code, 'version_conflict');
  assert.equal(invalid.structuredContent.current.phase, 'Completed');
  assert.equal((await call('get_status_history', { id })).history.length, 2);
  await call('pin_session', { id, bPinned: false, requestId: 'pin' });
  await call('add_session_tag', { id, tag: '演示', requestId: 'tag' });
  assert.match((await call('export_session', { id })).markdown, /GuideController/);
  const changed = await call('get_session', { id });
  assert.equal(changed.session.bPinned, false);
  assert.ok(changed.session.tags.includes('演示'));
  const guarded = await client.callTool({ name: 'list_sessions', arguments: { facets: { malicious: ['x'] } } });
  assert.equal(guarded.isError, true);
  console.log('MCP business tools passed');
} finally {
  await client.close();
}
