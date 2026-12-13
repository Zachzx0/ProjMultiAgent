import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PairAssessment } from '../server/cli/assessment.js';
import { CliRegistry } from '../server/cli/registry.js';
import { CliService, readChoices } from '../server/cli/service.js';
import { ChangeFeed } from '../server/events.js';
import { TaskPreparation } from '../server/preparation.js';
import { WorkbenchStore } from '../server/store.js';
import { chooseModel, type CliBinding, type CliChoice, type CliEntry, type CliProposal } from '../shared/cli.js';

const prefix = join(tmpdir(), 'cli service ');
const signal = new AbortController().signal;

// Each shim has its own session store outside the shared packet directory.
const fixture = String.raw`
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { appendFileSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const args = process.argv.slice(2);
const model = args[1];
const prompt = readFileSync(0, 'utf8').trim();
appendFileSync(join(__dirname, 'calls'), args[0] + '\n');

function respond(text, sessionId) {

    console.log(JSON.stringify({ text, sessionId, model }));
}

function handoff() {

    const files = readdirSync('.');
    assert.equal(files.length, 1);
    const file = files[0];
    const path = join(process.cwd(), file);
    assert.equal(prompt, 'Read only this local JSON file. Follow its task field. Return one JSON object only. File: ' + path);

    const packet = JSON.parse(readFileSync(path, 'utf8'));
    const result = { version: packet.version, proof: packet.proof };
    const state = join(__dirname, 'session.json');
    let sessionId = randomUUID();

    if (file === 'review.json') {
        const original = JSON.parse(readFileSync(state, 'utf8'));
        assert.deepEqual(args, ['--model', original.model, '--resume', original.sessionId]);
        assert.equal(JSON.stringify(packet).includes(original.proof), false);
        assert.equal(packet.reason, 'review detail');
        assert.equal(packet.verdict, 'revise');

        sessionId = original.sessionId;
        result.originalProof = model === 'forgetful' ? 'wrong' : original.proof;
        result.verdict = packet.verdict;
    } else {
        assert.deepEqual(args, ['--model', model]);

        if (file === 'request.json') {
            writeFileSync(state, JSON.stringify({ sessionId, model, proof: packet.proof }));
            result.plan = 'private draft';
        } else {
            assert.equal(file, 'plan.json');
            assert.equal(packet.plan, 'private draft');

            if (model === 'forger') {
                result.proof = 'wrong';
            }

            result.verdict = 'revise';
            result.reason = 'review detail';
        }
    }

    respond(JSON.stringify(result), sessionId);
}

function suggest() {

    assert.deepEqual(readdirSync('.').sort(), ['SKILL.md', 'evidence.json']);
    const packet = JSON.parse(readFileSync('evidence.json', 'utf8'));
    assert.equal(packet.cli, 'custom');
    assert.equal(packet.official, '');
    assert.equal(packet.reference, '');
    assert.equal(packet.version, 'v1.2.3');
    assert.match(packet.help, /--model/);
    assert.doesNotMatch(packet.help, /probe-password|private-folder/);

    const runArgs = ['--model', '{model}'];

    if (model === 'unsafe') {
        runArgs.push('--bypass');
    }

    respond(JSON.stringify({
        executable: 'C:\\other.cmd', runArgs, resumeArgs: [], format: 'json',
        models: [{ provider: 'fixture', model: 'candidate' }]
    }), randomUUID());
}

if (args[0] === '--version') {
    console.log(readFileSync(join(__dirname, 'version'), 'utf8'));
} else if (args[0] === '--help') {
    writeFileSync('probe-only.txt', 'must stay in the probe directory');
    console.log('--model --resume\npassword=probe-password\nC:\\private-folder\\app');
} else if (prompt.startsWith('Output exactly')) {
    if (model === 'upgrader') {
        writeFileSync(join(__dirname, 'version'), 'v2.2.3');
    }

    respond(prompt.split(' ').pop(), randomUUID());
} else if (prompt.includes('evidence.json')) {
    suggest();
} else {
    handoff();
}
`;

function createService(root: string): CliService {

    // An existing empty registry prevents automatic discovery on the host.
    mkdirSync(join(root, 'Core'));
    writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

    return new CliService(root);
}

function installShim(root: string, name: string): string {

    const folder = join(root, 'node_modules', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), fixture);
    writeFileSync(join(folder, 'version'), 'v1.2.3');

    const executable = join(root, name + '.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\' + name + '\\mock.cjs" %*');

    return executable;
}

async function register(service: CliService, root: string, name: string, model: string, agentName = ''): Promise<CliChoice> {

    const executable = installShim(root, name);
    const entry = await service.handle('/api/cli/save', {
        id: '', revision: 0, template: 'custom', name, executable, format: 'json',
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: ['--model', '{model}', '--resume', '{session}'], models: [{ provider: 'fixture', model, agentName }]
    }, signal) as CliEntry;

    return chooseModel(entry.config, entry.config.models[0]);
}

async function verifyNamedAgents(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const author = await register(service, root.path, 'draft', 'alpha', '需求分析师');
    const reviewer = await register(service, root.path, 'review', 'beta', '方案审核员');
    assert.equal('agentName' in author, false);

    const result = await service.handle('/api/cli/pair', { author, reviewer }, signal) as PairAssessment;
    assert.equal(result.bPassed, true, result.message);
    assert.equal(result.steps[0], '需求分析师 → 方案审核员 → 需求分析师');
    assert.equal(result.confirmations[0].actualModel, 'alpha');
    assert.equal(result.confirmations[1].actualModel, 'beta');

    const duplicate = await register(service, root.path, 'another', 'alpha', '独立审核员');
    const invalid = await service.handle('/api/cli/pair', { author, reviewer: duplicate }, signal) as PairAssessment;
    assert.equal(invalid.bPassed, false);
    assert.match(invalid.message, /不同的底层模型/);
}

test('自定义名字显示在交接记录中，不能改变实际模型或审核独立性', verifyNamedAgents);

async function verifyHandoff(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const author = await register(service, root.path, 'draft', 'alpha');
    const reviewer = await register(service, root.path, 'review', 'beta');
    assert.equal(service.receipt(), null);

    const result = await service.handle('/api/cli/pair', { author, reviewer }, signal) as PairAssessment;
    assert.equal(result.bPassed, true, result.message);
    assert.equal(result.steps.length, 4);
    assert.equal(result.steps[0], 'draft → review → draft');
    assert.match(result.steps[1], /alpha.*SHA-256 [a-f0-9]{16}/);
    assert.match(result.steps[2], /beta.*revise.*SHA-256 [a-f0-9]{16}/);
    assert.match(result.steps[3], /alpha.*会话指纹 [a-f0-9]{16}/);

    const record = new CliService(root.path).receipt() as Record<string, unknown>;
    assert.equal(typeof record.checkedAt, 'string');
    assert.deepEqual(record, { ...result, author, reviewer, checkedAt: record.checkedAt });

    const session = JSON.parse(readFileSync(join(root.path, 'node_modules', 'draft', 'session.json'), 'utf8'));
    const text = JSON.stringify(record);
    assert.doesNotMatch(text, /private draft|review detail/);
    assert.equal(text.includes(session.proof), false);
    assert.equal(text.includes(session.sessionId), false);

    const choices = [author, reviewer];
    const bindings = await service.bindings(choices, signal);
    assert.equal(bindings.length, 2);
    assert.equal(result.confirmations.length, 2);

    for (const [index, binding] of bindings.entries()) {
        assert.equal(binding.config.id, choices[index].id);
        assert.deepEqual(binding.verification, result.confirmations[index]);
        assert.equal(binding.verification.bPassed, true);
        assert.equal(binding.verification.actualModel, choices[index].model);
        assert.match(binding.verification.message, /双 CLI 交接通过/);
    }

    assert.equal(readFileSync(join(root.path, 'node_modules', 'draft', 'calls'), 'utf8'), '--model\n--model\n');
    assert.equal(readFileSync(join(root.path, 'node_modules', 'review', 'calls'), 'utf8'), '--model\n');
}

async function rejectHandoff(authorModel: string, reviewerModel: string, expected: RegExp): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const author = await register(service, root.path, 'draft', authorModel);
    const reviewer = await register(service, root.path, 'review', reviewerModel);
    const result = await service.handle('/api/cli/pair', { author, reviewer }, signal) as PairAssessment;

    assert.equal(result.bPassed, false);
    assert.match(result.message, expected);
    assert.deepEqual(result.confirmations, []);
    assert.equal((service.receipt() as PairAssessment).bPassed, false);

    for (const entry of service.overview().entries) {
        assert.deepEqual(entry.verifications, []);
    }
}

async function verifyAssist(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const choice = await register(service, root.path, 'helper', 'alpha');
    const unsafe = await register(service, root.path, 'bad-helper', 'unsafe');
    const query = installShim(root.path, 'unknown');
    const before = service.overview().entries;

    const draft = await service.handle('/api/cli/assist', { choice, query }, signal) as CliProposal;
    assert.equal(draft.config.executable, query);
    assert.equal(draft.config.id, '');
    assert.equal(draft.config.revision, 0);
    assert.deepEqual(draft.config.runArgs, ['--model', '{model}']);
    assert.deepEqual(draft.config.models, [{ provider: 'fixture', model: 'candidate' }]);
    assert.deepEqual(service.overview().entries, before);

    await assert.rejects(service.handle('/api/cli/assist', { choice: unsafe, query }, signal), /提权/);
    assert.deepEqual(service.overview().entries, before);
}

async function invalidateVerification(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const choice = await register(service, root.path, 'draft', 'alpha');

    const verified = await service.handle('/api/cli/verify', { choice }, signal) as CliEntry;
    assert.equal(verified.check.version, '1.2.3');
    assert.equal(verified.verifications[0].bPassed, true);

    const same = await service.handle('/api/cli/check', { ...choice }, signal) as CliEntry;
    assert.deepEqual(same.verifications, verified.verifications);

    writeFileSync(join(root.path, 'node_modules', 'draft', 'version'), 'v2.2.3');
    const upgraded = await service.handle('/api/cli/check', { ...choice }, signal) as CliEntry;
    assert.equal(upgraded.check.bReady, true);
    assert.equal(upgraded.check.version, '2.2.3');
    assert.deepEqual(upgraded.verifications, []);
    assert.deepEqual(service.overview().entries[0].verifications, []);
}

async function rejectMixedVersions(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    await register(service, root.path, 'draft', 'upgrader');
    const { config } = service.overview().entries[0];
    config.models.push({ provider: 'fixture', model: 'beta' });
    const saved = await service.handle('/api/cli/save', { ...config }, signal) as CliEntry;

    const first = chooseModel(saved.config, saved.config.models[0]);
    const second = chooseModel(saved.config, saved.config.models[1]);
    await assert.rejects(service.bindings([first, second], signal), { status: 409, message: /验证状态已改变/ });

    const entry = service.overview().entries[0];
    assert.equal(entry.check.version, '2.2.3');
    assert.equal(entry.verifications.length, 1);
    assert.equal(entry.verifications[0].actualModel, second.model);
    assert.equal(entry.verifications[0].bPassed, true);

    // 复现同一升级过程，核对后台任务在汇总失败时保存的最后一份回执。
    writeFileSync(join(root.path, 'node_modules', 'draft', 'version'), 'v1.2.3');
    const store = new WorkbenchStore(root.path);
    const draft = { title: '验证', content: '版本变化', expectedSequence: 0 };
    const task = store.submit('', draft, [first, second]);
    const job = new TaskPreparation(task, store, service, new ChangeFeed(), signal);
    await job.completion;

    const failed = store.get(task.id);
    assert.equal(failed.status, 'failed');
    assert.ok(failed.preparation);
    assert.equal(failed.preparation.completed, 2);
    assert.match(failed.preparation.message, /验证状态已改变/);
    assert.ok(failed.bindings);
    assert.equal(failed.bindings[0].verification.actualModel, first.model);
    assert.equal(failed.bindings[1].verification.actualModel, second.model);
    const event = failed.events.at(-1);
    assert.ok(event);
    assert.ok(event.messages);
    assert.equal(event.messages[0].role, 'agent');
    assert.equal(event.messages[0].model, 'fixture / beta');
}

function replaceFirstReceipt(registry: CliRegistry, results: CliBinding[]): void {

    const { config, verification } = results[0];
    assert.equal(verification.bPassed, true);

    if (results.length === 1) {
        const replacement = { ...verification, bPassed: false, message: '另一轮复验失败。' };
        registry.verified(config.id, config.revision, replacement);
    }
}

async function rejectReplacedVerification(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const first = await register(service, root.path, 'draft', 'alpha');
    const second = await register(service, root.path, 'review', 'beta');
    const replace = replaceFirstReceipt.bind(null, new CliRegistry(root.path));

    await assert.rejects(service.bindings([first, second], signal, replace), { status: 409, message: /验证状态已改变/ });
}

function validateTaskChoices(): void {

    const identity = { id: 'one', revision: 1, provider: 'fixture', model: 'alpha' };
    const choice = { ...identity, bFast: false, effort: 'ultra' };
    assert.deepEqual(readChoices([{ ...choice, agentName: '忽略', runArgs: ['extra'] }, choice]), [choice]);
    assert.deepEqual(readChoices([identity]), [identity]);

    for (const fields of [{ bFast: 'true' }, { bFast: null }, { effort: '--help' }, { effort: 1 }, { effort: '' }]) {
        assert.throws(readChoices.bind(null, [{ ...identity, ...fields }]), { status: 400 });
    }

    assert.throws(readChoices.bind(null, [choice, { ...choice, bFast: true }]), { status: 400 });
}

async function isolateTaskOptions(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const service = createService(root.path);
    const unsupported = await register(service, root.path, 'custom', 'beta');
    await register(service, root.path, 'draft', 'alpha');
    const { config } = service.overview().entries[1];
    const updated = await service.handle('/api/cli/save', { ...config, template: 'claude' }, signal) as CliEntry;
    const author = chooseModel(updated.config, updated.config.models[0]);
    const first = { ...author, bFast: true, effort: 'xhigh' };

    await assert.rejects(service.bindings([first, { ...unsupported, bFast: true }], signal), /Fast/);
    await assert.rejects(service.bindings([{ ...first, effort: 'ultra' }], signal), /能力等级/);
    assert.deepEqual(service.overview().entries[1].verifications, []);

    const [binding] = await service.bindings([first], signal);
    assert.equal(binding.bFast, true);
    assert.equal(binding.effort, 'xhigh');
    const [second] = await service.bindings([{ ...author, bFast: false, effort: 'low' }], signal);
    assert.equal(second.bFast, false);
    assert.equal(second.effort, 'low');
    assert.deepEqual(second.verification, binding.verification);

    const [defaults] = await service.bindings([author], signal);
    assert.deepEqual(defaults, { config: updated.config, verification: binding.verification });
    assert.equal('bFast' in binding.verification, false);
    assert.equal('effort' in binding.verification, false);
    const calls = readFileSync(join(root.path, 'node_modules', 'draft', 'calls'), 'utf8');
    assert.equal(calls, '--version\n--help\n--model\n');
}

test('任务选项只保留允许的字段，同一成员不能重复配置不同选项', validateTaskChoices);
test('提交前检查全部成员的选项，任务间只复用模型验证', isolateTaskOptions);
test('双向交接仅传路径，原会话续接后保存脱敏回执，绑定时复用双方验证', verifyHandoff);
test('两个入口使用相同底层模型时拒绝交接', rejectHandoff.bind(null, 'alpha', 'other/ALPHA', /不同的底层模型/));
test('拒绝伪造本轮文件校验码的复核', rejectHandoff.bind(null, 'alpha', 'forger', /本轮文件/));
test('拒绝未恢复首轮校验码的回应', rejectHandoff.bind(null, 'forgetful', 'beta', /原会话的校验码/));
test('配置助手隔离探测目录，限定建议为原路径的安全草稿', verifyAssist);
test('版本不变保留验证，主版本升级后清除旧验证', invalidateVerification);
test('同一 CLI 验证两个模型期间升级，拒绝绑定不同版本的验证结果', rejectMixedVersions);
test('并发复验替换了已显示的回执时，拒绝绑定另一轮的结果', rejectReplacedVerification);
