import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { fixture } from './fixture.mjs';
import { desktopBinary } from '../../packages/chatmanager/desktop-binary.ts';
import { editorBinary } from './editor-bin.mjs';

const { root } = await fixture();
const profile = join(root, 'isolated-codex');
const market = join(root, 'isolated-market');
const extensions = join(root, 'isolated-extensions');
const editor = join(root, 'isolated-vscode');
const bin = process.env.CHATMANAGER_CODEX_BIN || desktopBinary();
const manager = 'chatmanager@chatmanager-local';
const hub = 'codex-hub@codex-hub-local';
const extension = 'chatmanager-local.chatmanager';
const bridge = 'codex-hub-local.codex-hub-bridge@0.3.0';
const current = JSON.parse(readFileSync('plugins/chatmanager/plugin.json', 'utf8')).version;
const old = process.env.CHATMANAGER_PREVIOUS_VERSION || '0.2.0';
assert.match(old, /^\d+\.\d+\.\d+$/u);
assert.notEqual(old, current);

for (const path of [profile, market, extensions, editor]) {
  mkdirSync(path);
}

function extract(version) {

  const data = readFileSync('dist/chatmanager/chatmanager-desktop-' + version + '.zip');

  for (const [name, bytes] of Object.entries(unzipSync(data))) {
    const path = resolve(market, name);
    assert.ok(path.startsWith(market + sep));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
}

function plugin(...args) {

  assert.ok(bin);
  return execFileSync(bin, ['plugin', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 45000, env: { ...process.env, CODEX_HOME: profile },
  });
}

function installation(name) {

  const data = plugin('list', '--marketplace', name, '--json');
  return JSON.parse(data).installed;
}

function identify(rows, name, version) {

  assert.equal(rows.length, 1);
  assert.equal(rows[0].pluginId, name);
  assert.equal(rows[0].version, version);
  assert.equal(rows[0].enabled, true);
}

function fingerprint(path) {

  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function verifyDesktop() {

  plugin('marketplace', 'add', resolve('dist/marketplace'));
  plugin('add', hub);
  const previous = installation('codex-hub-local');
  identify(previous, hub, '0.3.0');
  const file = join(profile, 'plugins/cache/codex-hub-local/codex-hub/0.3.0/plugin.json');
  const original = fingerprint(file);
  extract(old);
  plugin('marketplace', 'add', market);
  plugin('add', manager);
  identify(installation('chatmanager-local'), manager, old);
  extract(current);
  plugin('add', manager);
  identify(installation('chatmanager-local'), manager, current);
  identify(installation('codex-hub-local'), hub, '0.3.0');
  plugin('remove', manager);
  assert.equal(installation('chatmanager-local').length, 0);
  identify(installation('codex-hub-local'), hub, '0.3.0');
  assert.equal(original, fingerprint(file));
  console.log('PASS 5.5 · isolated Codex install, upgrade', old, '→', current, ', removal, Hub 0.3.0 retained');
}

function cliEntry() {

  const dir = dirname(editorBinary());
  const locations = [dir];

  for (const name of readdirSync(dir)) {
    if (/^[a-f0-9]{8,16}$/i.test(name)) {
      locations.push(join(dir, name));
    }
  }

  let cli = '';

  for (const folder of locations) {
    const path = join(folder, 'resources/app/out/cli.js');

    if (existsSync(path)) {
      cli = path;
      break;
    }
  }

  assert.ok(cli);
  return cli;
}

function vscode(...args) {

  const input = [cliEntry(), '--user-data-dir', editor, '--extensions-dir', extensions, ...args];
  return execFileSync(editorBinary(), input, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 45000,
    env: { ...process.env, VSCODE_DEV: '', ELECTRON_RUN_AS_NODE: '1', VSCODE_PORTABLE: '' },
  });
}

function registered() {

  const result = vscode('--list-extensions', '--show-versions').trim().split(/\r?\n/u);
  assert.ok(result.includes(bridge), result.join(','));
  return result;
}

function verifyEditor() {

  vscode('--install-extension', resolve('dist/codex-hub-bridge-0.3.0.vsix'));
  const hubExtension = join(extensions, 'codex-hub-local.codex-hub-bridge-0.3.0/package.json');
  const original = fingerprint(hubExtension);

  for (const version of [old, current]) {
    const file = resolve('dist/chatmanager/chatmanager-' + version + '.vsix');
    vscode('--install-extension', file);
    assert.ok(registered().includes(extension + '@' + version));
  }

  vscode('--uninstall-extension', extension);
  assert.ok(!registered().join(' ').includes(extension));
  assert.equal(original, fingerprint(hubExtension));
  console.log('PASS 5.5 · isolated VS Code install, upgrade', old, '→', current, ', removal, Hub Bridge 0.3.0 retained');
}

if (!process.argv.includes('--editor-only')) {
  verifyDesktop();
}

if (!process.argv.includes('--desktop-only')) {
  verifyEditor();
}
