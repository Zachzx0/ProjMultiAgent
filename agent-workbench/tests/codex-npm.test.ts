import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliRegistry } from '../server/cli/registry.js';
import { CliService } from '../server/cli/service.js';

const launcher = '"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*';
const fixture = String.raw`
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const command = process.argv.slice(2).join(' ');
appendFileSync(join(import.meta.dirname, 'calls'), command + '\n');

if (command === '--version') {
    console.log('codex-cli 0.177.4');
} else if (command === 'exec --help') {
    console.log('--skip-git-repo-check --sandbox --json --model');
} else if (command === 'debug models --bundled') {
    const models = [
        { slug: 'gpt-6.3-astra', visibility: 'list' },
        { slug: 'gpt-hidden', visibility: 'hide' }
    ];
    console.log(JSON.stringify({ models }));
} else if (command.startsWith('exec --skip-git-repo-check ')) {
    console.error("The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.");
    process.exitCode = 1;
} else {
    process.exitCode = 2;
}
`;

function installNpm(root: string): string {

    const bin = join(root, 'node_modules', '@openai', 'codex', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'package.json'), '{"type":"module"}');
    writeFileSync(join(bin, 'codex.js'), fixture);
    writeFileSync(join(root, 'codex.cmd'), launcher);

    return bin;
}

function isolate(root: string): void {

    process.env = {
        SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root, HOME: root, USERPROFILE: root,
        LOCALAPPDATA: root, APPDATA: root, ProgramFiles: root, PATH: [root, join(root, 'editor')].join(';')
    };
}

function verifyOrder(): void {

    using temporary = mkdtempDisposableSync(join(tmpdir(), 'workbench-codex-order-'));
    const root = temporary.path;
    const previous = process.env;

    try {
        isolate(root);
        const desktop = join(root, 'OpenAI', 'Codex', 'bin', 'deadbeef');
        mkdirSync(desktop, { recursive: true });
        writeFileSync(join(desktop, 'codex.exe'), '');
        const registry = new CliRegistry(root);
        const [original] = registry.overview().entries;
        assert.equal(original.config.executable, join(desktop, 'codex.exe'));

        mkdirSync(join(root, 'editor'));
        const editor = join(root, 'editor', 'codex.exe');
        writeFileSync(editor, '');
        writeFileSync(join(root, 'codex.cmd'), launcher);
        assert.equal(registry.suggest('codex').config.executable, editor);

        installNpm(root);
        const scan = registry.scan();
        assert.equal(scan.entries.length, 2);
        assert.deepEqual(scan.entries[0], original);
        assert.equal(scan.entries[1].config.executable, join(root, 'codex.cmd'));
        assert.equal(scan.entries[1].config.name, 'Codex（npm）');
        assert.deepEqual(registry.scan(), scan);

        const native = join(root, 'codex.exe');
        writeFileSync(native, '');
        assert.equal(registry.suggest('codex').config.executable, native);
    } finally {
        process.env = previous;
    }
}

async function verifyBundledModels(): Promise<void> {

    using temporary = mkdtempDisposableSync(join(tmpdir(), 'workbench-codex-models-'));
    const root = temporary.path;
    const previous = process.env;

    try {
        isolate(root);
        const bin = installNpm(root);
        mkdirSync(join(root, '.codex'));
        const cache = { client_version: '0.167.0', models: [{ slug: 'gpt-existing', visibility: 'list' }] };
        writeFileSync(join(root, '.codex', 'models_cache.json'), JSON.stringify(cache));

        const service = new CliService(root);
        const { entries: [entry] } = await service.scan(new AbortController().signal);
        assert.equal(entry.check.bReady, true, entry.check.message);
        assert.equal(entry.check.version, '0.177.4');
        assert.deepEqual(entry.config.models, [
            { provider: 'OpenAI', model: 'gpt-existing' },
            { provider: 'OpenAI', model: 'gpt-6.3-astra' }
        ]);
        assert.deepEqual(entry.verifications, []);
        assert.equal(readFileSync(join(bin, 'calls'), 'utf8'), '--version\nexec --help\ndebug models --bundled\n');

        const { id, revision, models } = entry.config;
        const choice = { id, revision, ...models[1] };
        await service.handle('/api/cli/verify', { choice }, new AbortController().signal);
        const [failed] = service.overview().entries[0].verifications;
        assert.equal(failed.bPassed, false);
        assert.match(failed.message, /^Codex 0\.177\.4 .*ChatGPT/);
    } finally {
        process.env = previous;
    }
}

test('Codex 按 PATH 目录顺序跳过损坏的 npm 入口，同目录优先 exe，重扫保留桌面版', verifyOrder);
test('Codex 扫描只读取本地 npm 清单，单独验证被拒时注明实际调用版本', verifyBundledModels);
