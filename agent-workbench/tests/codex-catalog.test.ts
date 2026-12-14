import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliRegistry } from '../server/cli/registry.js';
import { CliService } from '../server/cli/service.js';
import { cliCapabilities, type CliBinding, type CliEntry } from '../shared/cli.js';

const existingModel = { provider: 'OpenAI', model: 'gpt-existing', agentName: '审阅助手' };
const manualModel = { provider: 'Other', model: 'manual-model', agentName: '手动助手' };
const addedModel = { provider: 'OpenAI', model: 'gpt-6.3-astra' };
const check = { bReady: true, checkedAt: '2026-01-01', version: '1.0.0', message: '已检查' };
const verification = {
    provider: existingModel.provider, model: existingModel.model, bPassed: true,
    actualModel: existingModel.model, checkedAt: check.checkedAt, bSession: true, message: '已验证'
};

function writeCache(path: string, models: object[]): void {

    writeFileSync(path, JSON.stringify({ models }));
}

function installFixture(root: string, registry: CliRegistry): CliEntry {

    const executable = join(root, 'codex.exe');
    writeFileSync(executable, '');
    const { config } = registry.save({
        ...registry.suggest('Codex CLI').config, executable,
        name: '本地 Codex', models: [manualModel, existingModel]
    });
    registry.checked(config.id, config.revision, check);
    registry.verified(config.id, config.revision, verification);

    return registry.verified(config.id, config.revision, {
        ...verification, provider: manualModel.provider, model: manualModel.model,
        actualModel: manualModel.model, bPassed: false
    });
}

function withCatalog(
    run: (root: string, cache: string, registry: CliRegistry, initial: CliEntry) => void
): void {

    using temporary = mkdtempDisposableSync(join(tmpdir(), 'workbench-codex-catalog-'));
    const root = temporary.path;
    mkdirSync(join(root, '.codex'));
    const cache = join(root, '.codex', 'models_cache.json');
    writeCache(cache, [{ slug: existingModel.model }]);
    const previous = process.env;

    try {
        process.env = {
            ...previous, PATH: root, USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, ProgramFiles: root
        };
        const registry = new CliRegistry(root);
        const initial = installFixture(root, registry);
        run(root, cache, registry, initial);
    } finally {
        process.env = previous;
    }
}

function verifyAppend(root: string, cache: string, registry: CliRegistry, initial: CliEntry): void {

    const nonCodex = registry.save({
        ...registry.suggest('Gemini CLI').config, executable: join(root, 'gemini.exe'), models: [existingModel]
    });
    writeCache(cache, [{ slug: addedModel.model }, { slug: existingModel.model }, { slug: addedModel.model }]);

    const scan = registry.scan();
    const expected = {
        ...initial,
        catalogBaseRevision: initial.config.revision,
        config: {
            ...initial.config, revision: initial.config.revision + 1, models: [...initial.config.models, addedModel]
        }
    };
    assert.deepEqual(scan.entries, [expected, nonCodex]);
    assert.deepEqual(new CliRegistry(root).get(initial.config.id), expected);
    assert.throws(registry.save.bind(registry, { ...initial.config, name: '过期修改' }), { status: 409 });
    assert.deepEqual(registry.scan(), scan);

    const service = new CliService(root);
    const addedChoice = { id: expected.config.id, revision: expected.config.revision, ...addedModel };
    assert.throws(service.cachedBinding.bind(service, addedChoice), /所选模型尚未验证/);

    writeFileSync(cache, '{"models":');
    assert.deepEqual(registry.scan().entries, scan.entries);
    unlinkSync(cache);
    assert.deepEqual(registry.scan().entries, scan.entries);
}

function verifyCapabilities(_root: string, cache: string, registry: CliRegistry, initial: CliEntry): void {

    writeCache(cache, [{
        slug: existingModel.model, service_tiers: [{ id: 'priority' }], supported_reasoning_levels: [{ effort: 'high' }]
    }]);
    const first = registry.scan();
    assert.deepEqual(first.entries, [initial]);
    assert.deepEqual(cliCapabilities(initial.config, existingModel, first.templates), { bFast: true, efforts: ['high'] });

    writeCache(cache, [{
        slug: existingModel.model, service_tiers: [], supported_reasoning_levels: [{ effort: 'low' }]
    }]);
    const second = registry.scan();
    assert.deepEqual(second.entries, [initial]);
    assert.deepEqual(cliCapabilities(initial.config, existingModel, second.templates), { bFast: false, efforts: ['low'] });
}

function catalogRow(_value: unknown, index: number): { slug: string } {

    return { slug: `gpt-test-${index}` };
}

function verifyLimitAndExclusion(_root: string, cache: string, registry: CliRegistry, initial: CliEntry): void {

    writeCache(cache, Array.from({ length: 203 }, catalogRow));
    const excluded = new Set([initial.config.executable.toLowerCase()]);
    assert.deepEqual(registry.scan(excluded).entries, [initial]);

    const { entries } = registry.scan();
    assert.equal(entries.length, 1);
    const { models, revision } = entries[0].config;
    assert.equal(models.length, 200);
    assert.equal(revision, initial.config.revision + 1);
    assert.deepEqual(models.slice(0, 2), initial.config.models);
    assert.deepEqual(models[2], { provider: 'OpenAI', model: 'gpt-test-0' });
    assert.deepEqual(models[199], { provider: 'OpenAI', model: 'gpt-test-197' });
    assert.deepEqual(registry.scan().entries, entries);
}

function verifyBinding(root: string, cache: string, registry: CliRegistry, initial: CliEntry): void {

    const service = new CliService(root);
    const binding: CliBinding = { config: initial.config, verification };
    service.checkBinding(binding);
    writeCache(cache, [{ slug: existingModel.model }, { slug: addedModel.model }]);

    const { entries: [updated] } = registry.scan();
    assert.equal(updated.config.revision, initial.config.revision + 1);
    service.checkBinding(binding);

    const { id, revision } = updated.config;
    registry.checked(id, revision, { ...check, bReady: false });
    assert.throws(service.checkBinding.bind(service, binding), { status: 409 });

    registry.checked(id, revision, check);
    registry.verified(id, revision, verification);
    registry.save({ ...updated.config, runArgs: ['exec', '--json', '--model', '{model}', '-'] });
    assert.throws(service.checkBinding.bind(service, binding), /CLI 调用配置已更改/);
}

test('扫描只追加缺失的 Codex 模型，保留用户编辑和验证结果', withCatalog.bind(null, verifyAppend));
test('缓存能力变更实时反映到模板，不增加配置版本', withCatalog.bind(null, verifyCapabilities));
test('跳过排除路径，并将已有模型和追加模型的总数限制为 200', withCatalog.bind(null, verifyLimitAndExclusion));
test('添加模型后历史 Codex 快照仍可通过检查，检查失败或调用参数变化时拒绝', withCatalog.bind(null, verifyBinding));
