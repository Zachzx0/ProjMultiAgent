import { strict as assert } from 'node:assert';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { fixture } from './fixture.mjs';
import { desktopBinary } from '../../packages/chatmanager/desktop-binary.ts';

const { root } = await fixture();
const entry = join(root, 'adapter.mjs');
await build({
  stdin: {
    contents: [
      "export { NativeProvider } from './apps/chatmanager/service/provider';",
      "export { agyModels, codexModels, configureAgy } from './apps/chatmanager/service/models';",
      "export { requireChoice } from './packages/chatmanager/work';",
    ].join('\n'),
    resolveDir: process.cwd(), loader: 'ts',
  },
  outfile: entry, platform: 'node', target: 'node24', bundle: true, format: 'esm',
});
const { NativeProvider, agyModels, codexModels, configureAgy, requireChoice } = await import(pathToFileURL(entry).href);

class Protocol {
  responses;

  requests = [];

  constructor(responses) {

    this.responses = responses;
  }

  write(data) {

    this.requests.push(data.method);
  }

  async request(method) {

    this.requests.push(method);
    assert.ok(Object.hasOwn(this.responses, method), method);
    return this.responses[method];
  }
}

function installedDesktop() {

  const bin = join(root, 'OpenAI', 'Codex', 'bin');
  const first = join(bin, '0123456789abcdef');
  const second = join(bin, 'abcdef0123456789');
  const empty = join(bin, '1111111111111111');
  const other = join(bin, 'project');

  for (const path of [first, second, empty, other]) {
    mkdirSync(path, { recursive: true });
  }

  writeFileSync(join(other, 'codex.exe'), '');
  assert.equal(desktopBinary(root, other), '');
  assert.equal(desktopBinary('.', other), '');
  const original = join(first, 'codex.exe');
  const current = join(second, 'codex.exe');
  writeFileSync(original, '');
  writeFileSync(current, '');
  utimesSync(original, 1000, 1000);

  assert.equal(desktopBinary(root, [other, empty].join(delimiter)), current);
  assert.equal(desktopBinary(root, [other, '"' + first + '"', second].join(delimiter)), original);
  assert.equal(desktopBinary(root, ''), current);
  console.log('PASS desktop CLI discovery · empty, unrelated and multiple version directories');
}

async function missingTool() {

  const provider = new NativeProvider();

  for (const tool of ['Codex', 'Antigravity']) {
    const path = join(root, 'missing-' + tool + '.exe');

    if (tool === 'Codex') {
      process.env.CHATMANAGER_MODEL_CODEX = path;
    } else {
      process.env.CHATMANAGER_MODEL_AGY = path;
    }

    await assert.rejects(provider.detect(tool), /未找到/);
  }
}

async function codex() {

  const rpc = new Protocol({
    initialize: {}, 'account/read': { account: null, requiresOpenaiAuth: true },
  });
  await assert.rejects(codexModels(rpc), /未登录/);
  assert.deepEqual(rpc.requests, ['initialize', 'initialized', 'account/read']);
  const profile = { tool: 'Codex', model: 'first', effort: 'low', mode: 'default' };
  const live = { model: 'first', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] };
  const data = [live, { model: 'retired', hidden: true }];
  const accessible = new Protocol({
    initialize: {}, 'account/read': { account: {} }, 'model/list': { data }, 'collaborationMode/list': { data: [] },
  });
  const info = await codexModels(accessible);
  requireChoice(info, profile);
  assert.throws(requireChoice.bind(null, info, { ...profile, effort: 'high' }), /推理强度/);
  assert.throws(requireChoice.bind(null, info, { ...profile, model: 'retired' }), /没有提供/);
  assert.throws(requireChoice.bind(null, info, { ...profile, mode: 'fast' }), /没有提供/);
  assert.ok(!accessible.requests.includes('turn/start'));
}

async function agy() {

  const incompatible = new Protocol({ initialize: { protocolVersion: 0 } });
  await assert.rejects(agyModels(incompatible), /协议版本/);
  const models = { availableModels: [{ modelId: 'fixture-low' }] };
  const configOptions = [
    { id: 'model', currentValue: 'fixture', options: [{ value: 'fixture' }] },
    { id: 'mode', currentValue: 'default', options: [{ value: 'default' }, { value: 'unrestricted' }] },
    { id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }] },
  ];
  const session = { sessionId: 'local', models, configOptions };
  const rpc = new Protocol({
    initialize: { protocolVersion: 1 }, 'session/new': session, 'session/set_config_option': session,
  });
  const { capability } = await agyModels(rpc);
  assert.deepEqual(capability.modes, ['default']);
  const profile = { model: 'fixture', tool: 'Antigravity', effort: 'low', mode: 'default' };
  requireChoice(capability, profile);
  assert.throws(requireChoice.bind(null, capability, { ...profile, mode: 'unrestricted' }), /没有提供/);
  await assert.rejects(configureAgy(rpc, session, { ...profile, effort: 'high' }), /未确认/);
  assert.ok(!rpc.requests.includes('session/prompt'));
}

installedDesktop();
await missingTool();
await codex();
await agy();
console.log('PASS 3.2 · missing binaries, authentication, model retirement, modes, unsupported effort, mismatched setup');
