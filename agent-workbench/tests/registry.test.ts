import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliRegistry, validateConfig } from '../server/cli/registry.js';
import { cliCapabilities, type CliConfig } from '../shared/cli.js';

const prefix = join(tmpdir(), 'workbench-registry-');
const check = { bReady: true, checkedAt: '2026-01-01', message: '测试', version: '1' };
const target = { provider: 'Example', model: 'model-A' };
const result = {
    ...target, bPassed: true, checkedAt: check.checkedAt, actualModel: 'model-A', message: '测试', bSession: true
};

function isolated(root: string, run: (registry: CliRegistry) => void): void {

    const previous = process.env;

    try {
        process.env = {
            ...previous, PATH: root, USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, ProgramFiles: root
        };
        run(new CliRegistry(root));
    } finally {
        process.env = previous;
    }
}

function verifyDiscovery(root: string, registry: CliRegistry): void {

    const initial = registry.overview();
    assert.equal(initial.entries.length, 1);
    const first = initial.entries[0];
    assert.equal(first.config.executable, join(root, '.local', 'bin', 'codex.exe'));
    assert.deepEqual(first.config.helpArgs, ['exec', '--help']);
    assert.deepEqual(first.config.models, [{ provider: 'OpenAI', model: 'gpt-test' }]);
    const capabilities = cliCapabilities(first.config, first.config.models[0], initial.templates);
    assert.deepEqual(capabilities, { bFast: false, efforts: ['low', 'xhigh'] });
    assert.equal(first.check.bReady, false);
    assert.deepEqual(first.verifications, []);
    assert.deepEqual(registry.scan(), initial);

    for (const item of initial.templates) {
        const config = { ...item.config, executable: join(root, 'demo.exe') };
        assert.deepEqual(validateConfig(config), config);
    }

    const named = { ...first.config.models[0], agentName: '校对助手' };
    const edited = registry.save({ ...first.config, name: '保留改名', models: [named] });
    assert.deepEqual(edited.config.models, [named]);
    writeFileSync(join(root, 'codebuddy.cmd'), 'not a real CLI');
    assert.deepEqual(registry.scan().entries, [edited]);
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'buddy.js'), '');
    writeFileSync(join(root, 'codebuddy.cmd'), '"%_prog%" "%dp0%\\node_modules\\buddy.js" %*');
    assert.deepEqual(new CliRegistry(root).overview().entries, [edited]);

    const scan = registry.scan();
    assert.deepEqual(scan.entries[0], edited);
    assert.equal(scan.entries[1].config.template, 'codebuddy');
    assert.deepEqual(registry.scan(), scan);

    for (const entry of scan.entries) {
        registry.remove(entry.config.id, entry.config.revision);
    }

    assert.deepEqual(new CliRegistry(root).overview().entries, []);
}

function scanInstalled(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    mkdirSync(join(root, '.local', 'bin'), { recursive: true });
    mkdirSync(join(root, '.codex'));
    const cached = {
        slug: 'gpt-test', service_tiers: [],
        supported_reasoning_levels: [{ effort: 'xhigh' }, { effort: '--invalid' }, null, { effort: 'low' }]
    };
    const models = [cached, {}, null, { slug: 'unrelated' }, { slug: 'gpt-test' }, { slug: 'gpt-sk-abcdefghi' }];
    writeFileSync(join(root, '.codex', 'models_cache.json'), JSON.stringify({ models }));
    writeFileSync(join(root, 'codex.cmd'), 'not a real CLI');
    writeFileSync(join(root, '.local', 'bin', 'codex.exe'), '');
    mkdirSync(join(root, 'dsh.exe'));
    isolated(root, verifyDiscovery.bind(null, root));
}

function verifyDesktop(root: string, expected: string, registry: CliRegistry): void {

    const entries = registry.overview().entries;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].config.executable, expected);
    assert.equal(registry.suggest('Codex CLI').config.executable, expected);
    assert.equal(registry.suggest(root).config.executable, join(root, 'codex.cmd'));
}

function desktopWithoutPath(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const bin = join(root, 'OpenAI', 'Codex', 'bin');
    const old = join(bin, '0000000000000001');
    const latest = join(bin, '0000000000000002');
    mkdirSync(old, { recursive: true });
    mkdirSync(latest);
    writeFileSync(join(old, 'codex.exe'), '');
    utimesSync(join(old, 'codex.exe'), 1000, 1000);
    writeFileSync(join(latest, 'codex.exe'), '');
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'codex.js'), '');
    writeFileSync(join(root, 'codex.cmd'), '"%_prog%" "%dp0%\\node_modules\\codex.js" %*');
    isolated(root, verifyDesktop.bind(null, root, join(latest, 'codex.exe')));
}

function verifyChanges(root: string, registry: CliRegistry): void {

    const second = new CliRegistry(root);
    const source = registry.suggest(join(root, 'demo.cmd')).config;
    source.models = [target];
    source.runArgs = ['--vendor-flag', 'quiet', '--provider', '{provider}', '--model', '{model}'];
    const first = registry.save({ ...source, check, verifications: [result] });
    assert.equal(first.check.bReady, false);
    assert.deepEqual(first.verifications, []);

    const { id, revision } = first.config;
    registry.checked(id, revision, check);
    registry.verified(id, revision, result);
    const updated = registry.verified(id, revision, { ...result, bPassed: false });
    assert.equal(updated.verifications.length, 1);
    assert.equal(updated.verifications[0].bPassed, false);
    assert.deepEqual(second.get(id), updated);

    const changed = second.save({ ...first.config, name: '新名称', check: { bReady: false }, verifications: [result] });
    assert.equal(changed.config.revision, revision + 1);
    assert.deepEqual(changed.check, check);
    assert.deepEqual(changed.verifications, updated.verifications);
    assert.throws(registry.save.bind(registry, first.config), { status: 409 });
    assert.throws(registry.remove.bind(registry, id, revision), { status: 409 });
    assert.throws(registry.checked.bind(registry, id, revision, check), { status: 409 });
    assert.throws(registry.verified.bind(registry, id, revision, result), { status: 409 });
    assert.deepEqual(registry.get(id), changed);

    const file = join(root, 'Core', 'cli-configs.json');
    writeFileSync(file, '{"entries":');
    const damaged = new CliRegistry(root);
    assert.throws(damaged.scan.bind(damaged), { status: 500 });
    assert.throws(damaged.save.bind(damaged, source), { status: 500 });
    assert.equal(readFileSync(file, 'utf8'), '{"entries":');
}

function persistConfiguration(): void {

    using temporary = mkdtempDisposableSync(prefix);
    writeFileSync(join(temporary.path, 'demo.cmd'), '');
    isolated(temporary.path, verifyChanges.bind(null, temporary.path));
}

function verifyNames(root: string, registry: CliRegistry): void {

    const source = registry.suggest(join(root, 'demo.cmd')).config;
    const other = { ...target, provider: 'Second' };
    const first = registry.save({ ...source, models: [target, other] });
    const { id, revision } = first.config;
    const failed = { ...result, ...other, bPassed: false };
    registry.checked(id, revision, check);
    registry.verified(id, revision, result);
    registry.verified(id, revision, failed);

    const named = { ...target, agentName: '审稿人' };
    const second = { ...other, agentName: '审稿人' };
    const models = [{ ...target, agentName: '  审稿人　' }, second];
    const edited = registry.save({ ...first.config, models, verifications: [] });
    assert.equal(edited.config.revision, revision + 1);
    assert.deepEqual(edited.config.models, [named, second]);
    assert.deepEqual(edited.check, check);
    assert.deepEqual(edited.verifications, [result, failed]);
    assert.deepEqual(new CliRegistry(root).get(id), edited);
    assert.throws(registry.save.bind(registry, first.config), { status: 409 });

    const cleared = registry.save({ ...edited.config, models: [{ ...named, agentName: '　 ' }, second] });
    assert.equal(cleared.config.revision, revision + 2);
    assert.deepEqual(cleared.config.models, [target, second]);
    assert.deepEqual(cleared.check, check);
    assert.deepEqual(cleared.verifications, [result, failed]);
    assert.deepEqual(new CliRegistry(root).scan().entries, [cleared]);
}

function persistNames(): void {

    using temporary = mkdtempDisposableSync(prefix);
    writeFileSync(join(temporary.path, 'demo.cmd'), '');
    isolated(temporary.path, verifyNames.bind(null, temporary.path));
}

function verifyInvalidation(root: string, registry: CliRegistry): void {

    const source = registry.suggest(join(root, 'demo.cmd')).config;
    const named = { ...target, agentName: '同名' };
    const other = { ...named, model: 'model-B' };
    const edits: Partial<CliConfig>[] = [
        { template: 'gemini' }, { executable: join(root, 'other.exe') },
        { versionArgs: ['-V'] }, { helpArgs: ['-h'] }, { format: 'json' },
        { runArgs: ['--model', '{model}'] }, { resumeArgs: ['--resume', '{session}'] },
        { models: [{ ...named, provider: 'Second' }, other] },
        { models: [{ ...named, model: 'model-C' }, other] }, { models: [other, named] }
    ];

    for (const edit of edits) {
        const { config } = registry.save({ ...source, models: [named, other] });
        registry.checked(config.id, config.revision, check);
        registry.verified(config.id, config.revision, result);

        const changed = registry.save({ ...config, ...edit, check, verifications: [result] });
        assert.equal(changed.check.bReady, false);
        assert.deepEqual(changed.verifications, []);
        registry.remove(config.id, changed.config.revision);
    }
}

function invalidateReceipts(): void {

    using temporary = mkdtempDisposableSync(prefix);
    writeFileSync(join(temporary.path, 'demo.cmd'), '');
    isolated(temporary.path, verifyInvalidation.bind(null, temporary.path));
}

function verifyInputs(root: string, registry: CliRegistry): void {

    const proposal = registry.suggest('混元');
    assert.equal(proposal.config.template, 'codebuddy');
    assert.equal(proposal.config.executable, '');
    assert.equal(registry.suggest('a & del').config.template, 'custom');
    assert.equal(registry.suggest('DeepSeek Harness').config.runArgs.length, 0);
    writeFileSync(join(root, 'agy.exe'), '');
    const config = registry.suggest(root).config;
    assert.equal(config.template, 'antigravity');
    assert.equal(config.executable, join(root, 'agy.exe'));
    assert.doesNotMatch(registry.suggest('Antigravity CLI').message, /未找到/);
    assert.equal(registry.suggest('claude-code').config.template, 'claude');
    assert.deepEqual(registry.overview().entries, []);

    const bad: Partial<CliConfig>[] = [
        { executable: 'cli.exe' }, { executable: '\\\\server\\share\\cli.exe' },
        { executable: join(root, 'cmd.exe') }, { executable: join(root, 'pwsh.exe') },
        { executable: join(root, 'cli.ps1') }, { versionArgs: ['--help'] },
        { helpArgs: ['exec', '--help'] }, { helpArgs: ['--help', '--model'] },
        { runArgs: ['--model', '{model}', '&', 'dir'] }, { runArgs: ['--yolo'] }, { runArgs: ['--exec'] },
        { runArgs: ['--sandbox', 'workspace-write'] }, { runArgs: ['--tools', 'Bash'] },
        { runArgs: ['--dangerously-skip-permissions'] }, { runArgs: ['--api-key', 'value'] },
        { runArgs: ['--model', '{unknown}'] }, { resumeArgs: ['--resume', 'latest'] },
        { models: [target, { ...target, agentName: '不同名称' }] }, { models: [{ ...target, model: 'sk-abcdefghijk' }] }
    ];

    for (const patch of bad) {
        assert.throws(validateConfig.bind(null, { ...config, ...patch }), { status: 400 });
    }

    const named = { ...target, agentName: '名'.repeat(60) };
    assert.deepEqual(validateConfig({ ...config, models: [named] }).models, [named]);
    assert.deepEqual(validateConfig({ ...config, models: [{ ...target, agentName: '' }] }).models, [target]);

    for (const agentName of [null, 7, '名'.repeat(61), '甲\n乙', '甲\r乙', '甲\u2028乙', '甲\u2029乙', '甲\0乙', 'sk-abcdefghijk']) {
        const input = { ...config, models: [{ ...target, agentName }] };
        assert.throws(registry.save.bind(registry, input), { status: 400 });
    }

    assert.deepEqual(registry.overview().entries, []);
}

function validateInputs(): void {

    using temporary = mkdtempDisposableSync(prefix);
    isolated(temporary.path, verifyInputs.bind(null, temporary.path));
}

test('首次发现优先 exe，重复扫描保留用户编辑，重启保留空列表', scanInstalled);
test('PATH 缺少原生 Codex 时仅检查桌面版的一层哈希安装目录', desktopWithoutPath);
test('保存隔离检查结果，拒绝过期写入并保留损坏文件', persistConfiguration);
test('同名 Agent 按提供商和模型独立保存，改名和清空保留原验证', persistNames);
test('调用配置、模型标识或顺序变更时清除检查与验证结果', invalidateReceipts);
test('仅建议模板，拒绝解释器、命令和提权参数', validateInputs);
