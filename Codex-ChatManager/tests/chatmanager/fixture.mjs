import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export const runtime = resolve('dist/chatmanager/marketplace/plugins/chatmanager/runtime');

export async function fixture() {

  await mkdir('.sandbox', { recursive: true });
  const root = await mkdtemp(resolve('.sandbox/cm-'));
  const home = join(root, 'data');
  const alpha = join(root, '甲', 'Demo');
  const beta = join(root, '乙', 'Demo');
  const empty = join(root, '空项目');

  for (const folder of [home, alpha, beta, empty]) {
    await mkdir(folder, { recursive: true });
  }

  process.env.CHATMANAGER_HOME = home;
  const output = join(root, 'channel.mjs');
  await build({
    stdin: {
      contents: "export { Channel } from './packages/chatmanager/channel';\nexport { endpoint } from './packages/chatmanager/endpoint';",
      resolveDir: process.cwd(), loader: 'ts',
    },
    bundle: true, format: 'esm',
    outfile: output, platform: 'node', target: 'node24',
  });
  const { Channel, endpoint } = await import(pathToFileURL(output).href);
  console.log('Fixture', root);
  return { root, home, alpha, beta, empty, Channel, endpoint };
}

function hostRoots(paths) {

  const roots = [];

  for (const path of paths) {
    roots.push({ uri: pathToFileURL(path).href });
  }

  return { roots };
}

export async function desktop(home, paths) {

  const capabilities = {};

  if (paths) {
    capabilities.roots = {};
  }

  const client = new Client({ name: 'chatmanager-test', version: '1' }, { capabilities });

  if (paths) {
    client.setRequestHandler(ListRootsRequestSchema, hostRoots.bind(null, paths));
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(runtime, 'desktop.cjs')],
    env: { ...process.env, CHATMANAGER_HOME: home },
  });
  await client.connect(transport);
  return client;
}

export async function panel(client, view, input) {

  const result = await client.callTool({ name: 'chatmanager_panel', arguments: { view, input } });

  if (result.isError) {
    throw new Error(result.content[0].text);
  }

  return result.structuredContent;
}

export async function openView(client) {

  const response = await client.callTool({ name: 'open_chatmanager', arguments: {} });
  assert.ok(!response.isError);
  const id = response._meta['chatmanager/view'];
  assert.ok(id);
  assert.ok(!JSON.stringify(response.content).includes(id));
  assert.equal(response.structuredContent, undefined);
  return id;
}

export function action(binding, op, extra = {}) {

  return { binding, op, id: randomUUID(), ...extra };
}

export async function resource(client) {

  const result = await client.readResource({ uri: 'ui://chatmanager/workspace.html' });
  return result.contents[0].text;
}
