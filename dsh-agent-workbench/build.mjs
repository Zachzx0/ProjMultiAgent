import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const common = {
    bundle: true,
    target: 'es2023',
    legalComments: 'none',
    tsconfig: 'tsconfig.json'
};

await mkdir('dist', { recursive: true });
await build({
    ...common,
    entryPoints: ['src/host/index.ts'],
    platform: 'node',
    format: 'esm',
    outfile: 'dist/index.js'
});

const client = await build({
    ...common,
    entryPoints: ['src/client/index.tsx'],
    platform: 'browser',
    format: 'cjs',
    external: ['react'],
    outfile: 'dist/client.js',
    write: false
});

let css = '';
let script = '';

for (const file of client.outputFiles) {
    if (file.path.endsWith('.css')) {
        css = file.text;
    } else if (file.path.endsWith('.js')) {
        script = file.text;
    }
}

if (!css || !script) {
    throw new Error('Missing client assets');
}

// The Harness factory supplies React. Keep module state and styles private to this installation.
const source = [
    'window.__ModuleLoader__.load({',
    "    id: '@local/dsh-agent-workbench',",
    '    factory(require) {',
    '        const module = { exports: {} };',
    '        const workbenchStyle = ' + JSON.stringify(css) + ';',
    script,
    '        return module.exports;',
    '    }',
    '});',
    ''
];

await writeFile('dist/client.js', source.join('\n'));

const notices = [];

for (const dependency of ['@deepseek-ai/cosmokit', '@deepseek-ai/schemastery', 'zod']) {
    const license = await readFile('node_modules/' + dependency + '/LICENSE', 'utf8');
    notices.push(dependency + '\n\n' + license.trim());
}

await writeFile('dist/THIRD-PARTY-NOTICES.txt', notices.join('\n\n') + '\n');
