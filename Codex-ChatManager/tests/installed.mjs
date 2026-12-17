import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { api, launch, shutdown } from './service.mjs';

const { HUB_SERVER, CODEX_HOME, CODEX_HUB_DATA } = process.env;
assert.ok(CODEX_HOME.includes('clean-'));
assert.ok(CODEX_HUB_DATA.includes('clean-'));
const env = { CODEX_HOME, CODEX_HUB_DATA, HUB_FILES_ONLY: '1' };
const client = new Client({ name: 'local-check', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [HUB_SERVER], env });
const web = await launch(false, env);

try {
  await client.connect(transport);
  const result = await client.callTool({ name: 'search_sessions', arguments: { q: 'GuideController.ts' } });
  assert.equal(result.structuredContent.total, 1);
  const change = { id: 'shared', requestId: randomUUID(), phase: 'Planning', expectedVersion: 0 };
  const changed = await client.callTool({ name: 'set_session_status', arguments: change });
  assert.equal(changed.structuredContent.phase, 'Planning');
  const res = await api(web.url, 'get_session', { id: 'shared' });
  assert.equal((await res.json()).session.phase, 'Planning');
  const commit = { ...change, requestId: randomUUID(), phase: 'Executing', expectedVersion: 1 };
  assert.ok((await api(web.url, 'set_session_status', commit)).ok);
  const history = await client.callTool({ name: 'get_status_history', arguments: { id: 'shared' } });
  assert.equal(history.structuredContent.history.at(-1).phase, 'Executing');
  console.log('Packaged Web and MCP storage interoperable');
} finally {
  await client.close();
  await shutdown(web.child);
}
