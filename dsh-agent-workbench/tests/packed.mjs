import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

using extracted = mkdtempDisposableSync(join(tmpdir(), 'awb-pack-'));
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const archive = manifest.name.slice(1).replace('/', '-') + '-' + manifest.version + '.tgz';
const root = join(extracted.path, 'package');
execFileSync('tar.exe', ['-xzf', join('dist', archive), '-C', extracted.path], { windowsHide: true });
assert.deepEqual(readdirSync(root).sort(), [
    'README.md', 'cordis.patch.yml', 'dist', 'docs', 'icon.svg', 'locale', 'package.json'
]);
assert.deepEqual(readdirSync(join(root, 'dist')).sort(), [
    'THIRD-PARTY-NOTICES.txt', 'WorkbenchCli.exe', 'client.js', 'index.js'
]);
execFileSync('powershell.exe', ['-NoProfile', '-File', 'tests/native.ps1'], {
    env: { ...process.env, AWB_BUNDLE_ROOT: root }, windowsHide: true, stdio: 'inherit'
});
console.log('PASS isolated package ' + archive);
