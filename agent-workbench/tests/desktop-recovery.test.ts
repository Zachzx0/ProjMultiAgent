import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliRegistry } from '../server/cli/registry.js';
import { CliService } from '../server/cli/service.js';
import type { CliBinding, CliConfig } from '../shared/cli.js';

const mockCli = String.raw`
const { appendFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);

if (args[0] === '--version') {
    console.log('codex-cli 2.0.0');
} else if (args[0] === '--help') {
    console.log('--model --resume');
} else {
    const prompt = readFileSync(0, 'utf8').trim();
    const token = prompt.split(' ').pop();
    const model = args[1];
    appendFileSync(join(__dirname, 'calls'), model + '\n');
    console.log(JSON.stringify({ type: 'thread.started', model, thread_id: 'test-session' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: token } }));
    console.log(JSON.stringify({ type: 'turn.completed' }));
}
`;

const signal = new AbortController().signal;

class DesktopFixture {
    public readonly before: string;

    public readonly after: string;

    public readonly calls: string;

    public readonly binding: CliBinding;

    public readonly service: CliService;

    public readonly registry: CliRegistry;

    public bTrusted = true;

    public constructor(root: string) {

        const folder = join(root, 'node_modules', 'desktop');
        mkdirSync(folder, { recursive: true });
        this.calls = join(folder, 'calls');
        this.before = join(root, 'missing.exe');
        this.after = join(root, 'fixture.cmd');
        writeFileSync(join(folder, 'mock.cjs'), mockCli);
        writeFileSync(this.after, '"%_prog%" "%dp0%\\node_modules\\desktop\\mock.cjs" %*');
        mkdirSync(join(root, 'Core'));
        writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

        this.registry = new CliRegistry(root);
        const model = { provider: 'fixture', model: 'test-model', agentName: '执行人' };
        const { config } = this.registry.save({
            id: '', revision: 0, name: '本机入口', template: 'codex', format: 'codex', executable: this.before,
            versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
            resumeArgs: ['--model', '{model}', '--resume', '{session}'], models: [model]
        });
        const checkedAt = new Date().toISOString();
        this.registry.checked(config.id, config.revision, { checkedAt, version: '1.0.0', bReady: true, message: '' });
        const verification = { ...model, checkedAt, bPassed: true, actualModel: model.model, bSession: true, message: '' };
        this.registry.verified(config.id, config.revision, verification);
        this.binding = { config, verification };
        this.service = new CliService(root, undefined, this);
    }

    public movedDesktopPath(config: CliConfig): string {

        return config.executable === this.before ? this.after : '';
    }

    public async signedCodex(path: string, abort: AbortSignal): Promise<boolean> {

        abort.throwIfAborted();
        assert.equal(path, this.after);

        return this.bTrusted;
    }
}

async function migrateDesktop(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'codex update '));
    const fixture = new DesktopFixture(root.path);
    const { binding, service, registry } = fixture;
    const snapshot = structuredClone(binding);
    await service.initialize(signal);
    const entry = registry.get(binding.config.id);
    assert.equal(entry.config.executable, fixture.after);
    assert.equal(entry.config.revision, binding.config.revision + 1);
    assert.deepEqual(entry.config.models, binding.config.models);
    assert.equal(entry.check.version, '2.0.0');
    assert.deepEqual(entry.verifications, []);
    assert.equal(existsSync(fixture.calls), false);
    assert.throws(registry.save.bind(registry, binding.config), { status: 409 });

    const [selected, parallel] = await Promise.all([
        service.prepareBinding(binding, signal), service.prepareBinding(binding, signal)
    ]);
    assert.deepEqual(parallel, selected);
    assert.equal(selected.config.executable, fixture.after);
    service.checkBinding(selected);
    await service.prepareBinding(binding, signal);
    assert.equal(readFileSync(fixture.calls, 'utf8'), 'test-model\n');
    assert.deepEqual(binding, snapshot);
    registry.save({ ...entry.config, runArgs: ['--model', '{model}', '--json'] });
    await assert.rejects(service.prepareBinding(binding, signal), /调用配置已更改/);
    assert.equal(readFileSync(fixture.calls, 'utf8'), 'test-model\n');
}

async function lateUpdate(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'codex move '));
    const fixture = new DesktopFixture(root.path);
    const { binding, service, registry } = fixture;
    fixture.bTrusted = false;
    await assert.rejects(service.prepareBinding(binding, signal), /签名/);
    assert.equal(registry.get(binding.config.id).config.executable, fixture.before);
    assert.equal(existsSync(fixture.calls), false);
    fixture.bTrusted = true;
    const selected = await service.prepareBinding(binding, signal);
    assert.equal(selected.config.executable, fixture.after);
    assert.equal(readFileSync(fixture.calls, 'utf8'), 'test-model\n');
    const wrong = { ...binding, verification: { ...binding.verification, actualModel: 'other' } };
    await assert.rejects(service.prepareBinding(wrong, signal), /实际模型已改变/);
    assert.equal(readFileSync(fixture.calls, 'utf8'), 'test-model\n');
}

async function migrateAfterScan(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'codex scan before upgrade '));
    const fixture = new DesktopFixture(root.path);
    const { registry, service, binding } = fixture;
    const previous = process.env;

    try {
        const home = root.path;
        process.env = { ...previous, PATH: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, ProgramFiles: home };
        mkdirSync(join(home, '.codex'));
        writeFileSync(join(home, '.codex', 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6.3-astra' }] }));
        registry.scan();
        assert.equal(registry.get(binding.config.id).config.models.length, 2);
        await service.initialize(signal);
        const upgraded = registry.get(binding.config.id);
        assert.equal(upgraded.config.executable, fixture.after);
        assert.equal(upgraded.catalogBaseRevision, upgraded.config.revision);
        assert.deepEqual(upgraded.verifications, []);
        assert.equal(existsSync(fixture.calls), false);

        const selected = await service.prepareBinding(binding, signal);
        service.checkBinding(selected);
        await service.prepareBinding(binding, signal);
        assert.equal(readFileSync(fixture.calls, 'utf8'), 'test-model\n');
        assert.equal(binding.config.models.length, 1);
    } finally {
        process.env = previous;
    }
}

async function isolatedScan(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'codex scan '));
    const fixture = new DesktopFixture(root.path);
    const { registry, service, binding } = fixture;
    fixture.bTrusted = false;
    const previous = process.env;

    try {
        const home = root.path;
        process.env = { ...previous, PATH: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, ProgramFiles: home };
        writeFileSync(join(home, 'agy.cmd'), '"%_prog%" "%dp0%\\node_modules\\desktop\\mock.cjs" %*');
        const before = registry.get(binding.config.id);
        const scan = await service.scan(signal);
        assert.deepEqual(scan.entries[0], before);
        assert.equal(scan.entries[1].config.template, 'antigravity');
        assert.equal(scan.entries[1].check.version, '2.0.0');
        assert.equal(existsSync(fixture.calls), false);
    } finally {
        process.env = previous;
    }
}

test('扫描追加模型后升级桌面 Codex，旧任务仍可按需复验并恢复', migrateAfterScan);
test('Codex 签名失败时保留原配置，仍能扫描其他 CLI', isolatedScan);
test('桌面 Codex 迁移保留历史快照，并行首次执行只复验一次，不接受其他参数变化', migrateDesktop);
test('执行前可恢复消失的入口，未通过签名检查不切换，模型不一致时暂停', lateUpdate);
