import { spawnSync } from 'node:child_process';
import { copyFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { archive } from './zip.mjs';
import { noticesForRuntime } from './notices.mjs';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const market = 'dist/marketplace';
const plugin = market + '/plugins/codex-hub';
const bridge = 'codex-hub-bridge-' + version + '.vsix';
const distribution = 'codex-hub-' + version + '.zip';
const portable = 'codex-hub-plugin-' + version + '.zip';

function packBridge() {

  const executable = resolve('node_modules/@vscode/vsce/vsce');
  const args = [executable, 'package', '--no-dependencies', '--allow-missing-repository', '--skip-license',
    '--out', resolve('dist', bridge)];
  const result = spawnSync(process.execPath, args, { cwd: 'apps/vscode-bridge', stdio: 'inherit', windowsHide: true });

  if (result.status !== 0) {
    throw new Error('VS Code 扩展打包失败');
  }
}

async function copyDocumentation() {

  await mkdir(market + '/docs', { recursive: true });

  for (const file of ['README.md', 'CHANGELOG.md', 'docs/compatibility.md', 'docs/verification.md']) {
    await copyFile(file, market + '/' + file);
  }

  for (const name of ['Start-Hub.cmd', 'Preview-Hub.cmd', 'Install-Plugin.cmd']) {
    const text = await readFile('launchers/' + name, 'utf8');
    await writeFile(market + '/' + name, text.replace(/\r?\n/g, '\r\n'));
  }
}

async function checksums() {

  const lines = [];

  for (const file of [distribution, portable, bridge]) {
    const digest = createHash('sha256').update(await readFile('dist/' + file)).digest('hex');
    lines.push(digest + '  ' + file);
  }

  await writeFile('dist/SHA256SUMS.txt', lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

await Promise.all([
  copyDocumentation(),
  noticesForRuntime(plugin + '/THIRD-PARTY-NOTICES.txt'),
]);
await copyFile(plugin + '/THIRD-PARTY-NOTICES.txt', 'apps/vscode-bridge/out/runtime/THIRD-PARTY-NOTICES.txt');
packBridge();
await copyFile('dist/' + bridge, market + '/' + bridge);
await Promise.all([
  archive(market, 'dist/' + distribution, bridge),
  archive(plugin, 'dist/' + portable),
]);
await checksums();
