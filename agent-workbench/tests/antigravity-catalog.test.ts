import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliRegistry } from '../server/cli/registry.js';
import { CliService } from '../server/cli/service.js';

const signal = new AbortController().signal;
const gemini = { provider: 'Antigravity', model: 'gemini-4-neon-high', agentName: 'Gemini 4 Neon (High)' };
const claude = { provider: 'Antigravity', model: 'claude-opus-5-5-low', agentName: 'Claude Opus 5.5 (Low)' };

const fixture = String.raw`
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const root = join(import.meta.dirname, '..');
appendFileSync(join(root, 'calls'), JSON.stringify(args) + '\n');

if (args.length !== 1) {
    process.exitCode = 2;
} else if (args[0] === '--version') {
    console.log('agy 1.2.3');
} else if (args[0] === '--help') {
    if (!existsSync(join(root, 'legacy'))) {
        console.log('Commands:\n  models          List available models');
    }

    console.log('--mode --model --output-format -p --conversation');
} else if (args[0] !== 'models') {
    process.exitCode = 2;
} else if (existsSync(join(root, 'fail'))) {
    console.error('private-diagnostic');
    process.exitCode = 1;
} else {
    console.log('Fetching available models...');
    console.log('gemini-4-neon-high\tGemini 4 Neon (High)');
    console.log('invalid slug!\tInvalid model');
    console.log('claude-opus-5-5-low\tClaude Opus 5.5 (Low)');
    console.log('gemini-4-neon-high\tDuplicate');
}
`;

async function withCatalog(run: (root: string, service: CliService) => Promise<void>): Promise<void> {

    using temporary = mkdtempDisposableSync(join(tmpdir(), 'workbench-agy-'));
    const root = temporary.path;
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'agy.mjs'), fixture);
    writeFileSync(join(root, 'agy.cmd'), '"%_prog%" "%dp0%\\node_modules\\agy.mjs" %*');

    const previous = process.env;

    try {
        process.env = {
            SystemRoot: previous.SystemRoot, TEMP: root, TMP: root, PATH: root, HOME: root,
            USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, ProgramFiles: root
        };
        const service = new CliService(root);
        const { entries } = service.overview();
        assert.equal(entries.length, 1);
        assert.equal(entries[0].config.executable, join(root, 'agy.cmd'));

        await run(root, service);
    } finally {
        process.env = previous;
    }
}

async function verifyDiscovery(root: string, service: CliService): Promise<void> {

    const { entries: [first] } = await service.scan(signal);
    assert.equal(first.check.bReady, true, first.check.message);
    assert.deepEqual(first.config.models, [gemini, claude]);
    assert.equal(readFileSync(join(root, 'calls'), 'utf8'), '["--version"]\n["--help"]\n["models"]\n');

    const { entries: [repeat] } = await service.scan(signal);
    assert.deepEqual(repeat.config, first.config);

    writeFileSync(join(root, 'fail'), '');
    const { entries: [failed] } = await service.scan(signal);
    assert.match(readFileSync(join(root, 'calls'), 'utf8'), /\["models"\]\n$/);
    assert.deepEqual(failed.config, first.config);
    assert.doesNotMatch(failed.check.message, /private-diagnostic/);
}

async function verifyAppend(root: string, service: CliService): Promise<void> {

    const registry = new CliRegistry(root);
    const manual = { provider: 'Local', model: 'manual-model', agentName: '手动助手' };
    const renamed = { ...gemini, provider: 'Google', agentName: '我的助手' };
    const { config } = registry.save({
        ...service.overview().entries[0].config, name: '本地工具', models: [manual, renamed]
    });

    const checkedAt = '2026-01-01';
    const verification = {
        checkedAt, provider: renamed.provider, model: renamed.model, actualModel: renamed.model,
        bPassed: true, bSession: true, message: '已验证'
    };
    registry.checked(config.id, config.revision, { checkedAt, bReady: true, version: '1.2.3', message: '已检查' });
    registry.verified(config.id, config.revision, verification);
    const binding = { config, verification };
    service.checkBinding(binding);

    const { entries: [updated] } = await service.scan(signal);
    assert.deepEqual(updated.config, {
        ...config, revision: config.revision + 1, models: [manual, renamed, claude]
    });
    assert.deepEqual(updated.verifications, [verification]);
    service.checkBinding(binding);
}

async function verifyUnavailable(root: string, service: CliService): Promise<void> {

    writeFileSync(join(root, 'fail'), '');
    const { entries: [entry] } = await service.scan(signal);
    assert.deepEqual(entry.config.models, []);
    assert.equal(entry.check.bReady, false);
    assert.equal(entry.check.bNeedsConfiguration, true);
    assert.match(entry.check.message, /模型/);
    assert.doesNotMatch(entry.check.message, /private-diagnostic/);
}

async function verifyCatalogTrigger(root: string, service: CliService): Promise<void> {

    await service.initialize(signal);
    const calls = join(root, 'calls');
    assert.equal(readFileSync(calls, 'utf8'), '["--version"]\n["--help"]\n');
    const { id, revision } = service.overview().entries[0].config;
    await service.handle('/api/cli/check', { id, revision }, signal);
    assert.deepEqual(service.overview().entries[0].config.models, [gemini, claude]);

    writeFileSync(join(root, 'legacy'), '');
    const { entries: [entry] } = await service.scan(signal);
    assert.match(entry.check.message, /未列出 models/);
    assert.deepEqual(entry.config.models, [gemini, claude]);
    assert.equal(readFileSync(calls, 'utf8').split('["models"]').length - 1, 1);
}

test('启动时不查 Antigravity 模型，单独检查可补齐，旧版未列出命令则跳过查询', withCatalog.bind(null, verifyCatalogTrigger));
test('Antigravity 扫描只导入有效模型，重复扫描及查询失败保留配置', withCatalog.bind(null, verifyDiscovery));
test('按模型编号去重，追加模型后保留用户命名、顺序和旧任务回执', withCatalog.bind(null, verifyAppend));
test('未配置模型时查询失败提供提示，隐藏原始诊断', withCatalog.bind(null, verifyUnavailable));
