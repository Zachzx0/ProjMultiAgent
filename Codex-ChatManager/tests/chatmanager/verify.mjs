import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';

const output = 'dist/chatmanager';
const local = [
  'capabilities', 'recovery', 'queue', 'changes', 'crash', 'books', 'project',
  'integration', 'lifecycle', 'studio', 'display', 'project-storage', 'multi-project', 'project-management-ui', 'background',
];
const native = ['desktop', 'model-entry', 'integration', 'display', 'ide', 'project-ui', 'review-sync'];

function packageContents(file) {

  return unzipSync(readFileSync(join(output, file)));
}

function checkPackage() {

  const { version } = JSON.parse(readFileSync('plugins/chatmanager/plugin.json', 'utf8'));
  const desktop = packageContents('chatmanager-desktop-' + version + '.zip');
  const editor = packageContents('chatmanager-' + version + '.vsix');
  const folder = 'plugins/chatmanager/';
  const runtime = folder + 'runtime/';

  for (const file of ['README.md', '.agents/plugins/marketplace.json', folder + 'plugin.json', folder + 'mcp.json',
    folder + 'skills/chatmanager/SKILL.md', runtime + 'desktop.cjs']) {
    assert.ok(readFileSync(join(output, 'marketplace', file)).equals(desktop[file]), file);
  }

  const manifest = JSON.parse(Buffer.from(editor['extension/package.json']).toString('utf8'));
  assert.equal(manifest.version, version);

  for (const file of ['index.html', 'service.cjs', 'THIRD-PARTY-NOTICES.txt']) {
    const built = readFileSync(join(output, 'marketplace', runtime, file));
    assert.ok(built.equals(desktop[runtime + file]), 'desktop ' + file);
    assert.ok(built.equals(editor['extension/out/' + file]), 'editor ' + file);
  }

  assert.ok(readFileSync('apps/chatmanager/vscode/out/extension.cjs').equals(editor['extension/out/extension.cjs']));
  console.log('PASS · ChatManager', version, 'desktop and VSIX resources match build');
}

function runCase(name, ...options) {

  const args = ['tests/chatmanager/' + name + '.mjs', ...options];
  console.log('\n▶', ...args);
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', windowsHide: true });

  if (result.error) {
    throw result.error;
  }

  assert.equal(result.status, 0, '未通过 ' + args.join(' '));
}

checkPackage();

for (const name of local) {
  runCase(name);
}

console.log('PASS ·', local.length, 'local suites');

if (process.argv.includes('--hosts')) {
  for (const name of native) {
    if (name === 'ide') {
      runCase(name, '--native', '--reopen');
    } else {
      runCase(name, '--native');
    }
  }

  console.log('PASS ·', native.length, 'host suites (Codex panel shell simulated)');
}
