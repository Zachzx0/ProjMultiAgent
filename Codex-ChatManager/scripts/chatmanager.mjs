import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { noticesForRuntime } from './notices.mjs';
import { archive } from './zip.mjs';

const root = 'apps/chatmanager';
const distribution = 'dist/chatmanager';
const market = distribution + '/marketplace';
const runtime = market + '/plugins/chatmanager/runtime';
const editor = root + '/vscode';
const out = editor + '/out';

async function bundle(source, output, target) {

  const define = {};

  if (source === editor + '/extension.ts') {
    // 校验库会探测浏览器环境。编辑器扩展运行在 Node 中，避免触发宿主的浏览器兼容警告。
    define.navigator = 'undefined';
  }

  await build({
    target, define,
    entryPoints: [source],
    outfile: output,
    platform: 'node',
    bundle: true,
    external: ['vscode'],
    format: 'cjs',
    legalComments: 'eof',
    minify: true,
  });
}

async function buildPanel() {

  const result = await build({
    entryPoints: [root + '/ui/workspace.tsx'],
    bundle: true,
    minify: true,
    platform: 'browser',
    target: 'chrome124',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    write: false,
    legalComments: 'eof',
  });
  const script = result.outputFiles[0].text.replaceAll(/<\/script/gi, '<\\/script');
  const base = await readFile(root + '/ui/style.css', 'utf8');
  const studio = await readFile(root + '/ui/studio.css', 'utf8');
  const work = await readFile(root + '/ui/work.css', 'utf8');
  const css = [base, studio, work].join('\n');
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ChatManager</title><style>${css}</style></head>
<body><div id="app"></div><script>${script}</script></body></html>`;
  await writeFile(runtime + '/index.html', html);
}

async function packageEditor() {

  const manifest = JSON.parse(await readFile(editor + '/package.json', 'utf8'));
  const name = `chatmanager-${manifest.version}.vsix`;
  const args = [
    resolve('node_modules/@vscode/vsce/vsce'), 'package', '--no-dependencies',
    '--allow-missing-repository', '--skip-license', '--out', resolve(distribution, name),
  ];
  const result = spawnSync(process.execPath, args, { cwd: editor, stdio: 'inherit', windowsHide: true });

  if (result.status !== 0) {
    throw new Error('ChatManager 编辑器安装包生成失败。');
  }

  await archive(market, `${distribution}/chatmanager-desktop-${manifest.version}.zip`);
}

await mkdir(market + '/.agents/plugins', { recursive: true });
await cp('plugins/chatmanager', market + '/plugins/chatmanager', { recursive: true });
await copyFile('catalog/chatmanager.json', market + '/.agents/plugins/marketplace.json');
await copyFile('docs/chatmanager/install.md', market + '/README.md');
await mkdir(runtime, { recursive: true });
await mkdir(out, { recursive: true });
await Promise.all([
  buildPanel(),
  bundle(root + '/service/main.ts', runtime + '/service.cjs', 'node24'),
  bundle(root + '/desktop/server.ts', runtime + '/desktop.cjs', 'node24'),
  bundle(editor + '/extension.ts', out + '/extension.cjs', 'node22'),
]);

for (const file of ['index.html', 'service.cjs']) {
  await copyFile(runtime + '/' + file, out + '/' + file);
}

if (process.argv.includes('--pack')) {
  await noticesForRuntime(runtime + '/THIRD-PARTY-NOTICES.txt');
  await copyFile(runtime + '/THIRD-PARTY-NOTICES.txt', out + '/THIRD-PARTY-NOTICES.txt');
  await packageEditor();
}

console.log('ChatManager · ' + resolve(market));
