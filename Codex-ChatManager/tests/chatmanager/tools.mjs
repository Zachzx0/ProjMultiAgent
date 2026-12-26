import { strict as assert } from 'node:assert';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = await mkdtemp(join(tmpdir(), 'cm-native-'));
const entry = join(root, 'provider.mjs');
await build({
  entryPoints: ['apps/chatmanager/service/provider.ts'], outfile: entry, platform: 'node',
  bundle: true, format: 'esm', target: 'node24',
});
const { NativeProvider } = await import(pathToFileURL(entry).href);
const provider = new NativeProvider();
const tool = process.argv.includes('--agy') ? 'Antigravity' : 'Codex';
const catalog = await provider.detect(tool);
const selected = catalog.models.find(defaultModel);
assert.ok(selected);
let effort = selected.preferred;

if (selected.efforts.includes('low')) {
  effort = 'low';
}

const profile = { tool, model: selected.id, mode: 'default', effort };
console.log({ profile, count: catalog.models.length, modes: catalog.modes });
const call = provider.create(tool);
const bStop = process.argv.includes('--cancel');

function defaultModel(item) {

  return item.id === catalog.preferred;
}

function beforeSend(native) {

  assert.ok(native);
}

function started(native, turn) {

  assert.ok(native);
  assert.ok(turn);
  console.log(tool, '已提交', Date.now());

  if (bStop) {
    call.cancel();
  }
}

if (process.argv.includes('--live')) {
  const reply = await call.run(profile, '只回答 CM-READY。不要调用任何工具。', { beforeSend, started });
  console.log({ status: reply.status, ended: Date.now() });

  if (reply.status === '完成') {
    assert.match(reply.text, /CM-READY/);
  } else {
    console.log(reply.text.slice(0, 250));
  }

  assert.equal(reply.status, bStop ? '已暂停' : '完成');
} else {
  call.cancel();
}
