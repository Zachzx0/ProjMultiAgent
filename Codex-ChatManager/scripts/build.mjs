import { mkdir, copyFile, cp } from 'node:fs/promises';
import { build as bundle } from 'esbuild';
import { build as buildWeb } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const runtime = 'plugins/codex-hub/runtime';
const market = 'dist/marketplace';
await mkdir(runtime, { recursive: true });
await Promise.all([
  bundle({
    entryPoints: ['apps/vscode-bridge/extension.ts'],
    platform: 'node',
    target: 'node20',
    bundle: true,
    minify: true,
    external: ['vscode'],
    outfile: 'apps/vscode-bridge/out/extension.cjs',
    format: 'cjs',
    legalComments: 'eof',
  }),
  buildWeb({
    root: 'apps/web',
    plugins: [viteSingleFile()],
    build: {
      outDir: '../../' + runtime,
      emptyOutDir: false,
      modulePreload: false,
      target: 'es2022',
    },
  }),
  bundle({
    entryPoints: ['apps/server/main.ts'],
    platform: 'node',
    target: 'node24',
    bundle: true,
    minify: true,
    outfile: runtime + '/server.cjs',
    format: 'cjs',
    legalComments: 'eof',
  }),
]);
await cp(runtime, 'apps/vscode-bridge/out/runtime', { recursive: true });
await mkdir(market + '/.agents/plugins', { recursive: true });
await copyFile('catalog/marketplace.json', market + '/.agents/plugins/marketplace.json');
await cp('plugins/codex-hub', market + '/plugins/codex-hub', { recursive: true });
