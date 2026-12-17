import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

const common = {
    bundle: true,
    target: 'es2023',
    legalComments: 'none',
    tsconfig: 'tsconfig.json'
};

await mkdir('dist', { recursive: true });

if (process.platform === 'win32') {
    const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    execFileSync(compiler, [
        '/nologo', '/target:winexe', '/codepage:65001', '/langversion:5', '/optimize+', '/warnaserror+',
        '/out:' + join('dist', 'WorkbenchCli.exe'), join('src', 'host', 'WorkbenchCli.cs')
    ], { windowsHide: true, stdio: 'inherit' });
}

await build({
    ...common,
    entryPoints: ['src/host/index.ts'],
    platform: 'node',
    define: { WORKBENCH_SKILL: JSON.stringify(await readFile('../agent-workbench/skills/configure-cli/SKILL.md', 'utf8')) },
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

// Validate a local preview with the installed market parser. No registry operation is performed.
const { name, version, engines } = JSON.parse(await readFile('package.json', 'utf8'));
const title = {};
const description = {};

for (const language of ['en', 'zh']) {
    const { meta } = JSON.parse(await readFile('locale/' + language + '.json', 'utf8'));
    title[language] = meta.title;
    description[language] = meta.description;
}

const icon = 'data:image/svg+xml;base64,' + (await readFile('icon.svg')).toString('base64');
const versions = [{ version, publishTimestamp: 0, source: { type: 'npm' }, engines: { dsh: engines.dsh } }];
const preview = {
    format: 1, title: { en: 'Local preview', zh: '本地预览' }, plugins: [{ name, title, description, icon, versions }]
};

await writeFile('dist/market-index.preview.json', JSON.stringify(preview, null, 2) + '\n');
