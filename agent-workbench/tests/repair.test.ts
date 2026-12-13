import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CliRegistry } from '../server/cli/registry.js';
import { createWorkbenchServer } from '../server/http.js';
import { WorkbenchStore } from '../server/store.js';
import { chooseModel, type CliChoice } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';
import type { ProfileInfo, ProjectRecommendation } from '../shared/project.js';

const prefix = join(tmpdir(), 'workbench repair ');
const cli = String.raw`
const { appendFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const [action, model] = process.argv.slice(2);

function respond(text) {

    console.log(JSON.stringify({ model, text, sessionId: '' }));
}

function perform(input) {

    const { stage, proof, repairLog, repairRound } = input;
    appendFileSync(join(__dirname, 'calls'), stage + '\n');
    const reply = { proof };

    if (input.evidence) {
        reply.rationale = '发现 MyGame.uproject 和 Build/BuildEditor.bat。';
        reply.profile = {
            name: 'MyGame', build: { file: 'Build/BuildEditor.bat', args: [], cwd: '.', minutes: 60 }
        };
    } else if (stage === 'plan') {
        reply.plan = '更新结果文件';
    } else if (stage === 'code') {
        const before = repairRound ? 'draft' : 'old';
        const after = repairRound ? 'fixed' : 'draft';
        reply.result = after;
        reply.changes = [{ path: 'result.txt', before, after }];

        if (repairRound) {
            appendFileSync(join(__dirname, 'diagnosis'), repairLog);
        }
    } else {
        reply.verdict = 'accept';
        reply.reason = '核对通过';
    }

    respond(JSON.stringify(reply));
}

if (action === '--version') {
    console.log('v1.0.0');
} else if (action === '--help') {
    console.log('--model');
} else {
    const prompt = readFileSync(0, 'utf8').trim();

    if (prompt.startsWith('Output exactly')) {
        respond(prompt.split(' ').pop());
    } else {
        perform(JSON.parse(prompt.split('\n').at(-1)));
    }
}
`;

const build = "require('node:fs').appendFileSync('trace', 'B');";
const check = `
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
appendFileSync('trace', 'T');

let bFailed = existsSync('fail');

if (!bFailed) {
    bFailed = readFileSync('result.txt', 'utf8') !== 'fixed';
}

if (bFailed) {
    console.error('invalid-result token=private-fixture-value');
    process.exitCode = 1;
}
`;

function configureCli(root: string, saved: string): CliChoice[] {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), cli);
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\mock.cjs" %*');
    writeFileSync(join(saved, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

    const { config } = new CliRegistry(saved).save({
        id: '', revision: 0, name: '修复测试', template: 'custom', format: 'json', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'], resumeArgs: [],
        models: [{ provider: 'mock', model: 'alpha' }]
    });

    return config.models.map(chooseModel.bind(null, config));
}

class Fixture {
    public readonly directory: string;

    private readonly store: WorkbenchStore;

    public readonly choices: CliChoice[];

    private readonly saved: string;

    private origin = '';

    public constructor(root: string, script = build) {

        this.saved = join(root, 'Saved');
        this.store = new WorkbenchStore(this.saved);
        this.choices = configureCli(root, this.saved);
        this.directory = join(root, 'project');
        mkdirSync(this.directory);
        writeFileSync(join(this.directory, 'result.txt'), 'old');
        writeFileSync(join(this.directory, 'build.cjs'), script);
        writeFileSync(join(this.directory, 'test.cjs'), check);
    }

    public async start() {

        const server = createWorkbenchServer(this.saved, join(this.saved, 'web'));
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const address = server.address();
        assert.ok(address);
        assert.ok(typeof address !== 'string');
        this.origin = 'http://127.0.0.1:' + address.port;

        return server;
    }

    public async post<T>(path: string, input: object, status = 200): Promise<T> {

        const call = request(this.origin + '/api/' + path, {
            method: 'POST', headers: { Origin: this.origin, 'Content-Type': 'application/json' }
        });
        const pending = once(call, 'response');
        call.end(JSON.stringify(input));
        const [response] = await pending;
        let body = '';

        for await (const chunk of response.setEncoding('utf8')) {
            body += chunk;
        }

        assert.equal(response.statusCode, status, body);

        return JSON.parse(body) as T;
    }

    public async submit(): Promise<TaskSnapshot> {

        const directory = this.directory;
        const profile = {
            name: '本地脚本',
            build: { file: 'node', args: ['build.cjs'], cwd: '.', minutes: 1 },
            test: { file: 'node', args: ['test.cjs'], cwd: '.', minutes: 1 }
        };
        const saved = await this.post<ProfileInfo>('project/save', { directory, profile, expectedRevision: '', confirmed: true });
        assert.ok(saved.revision);

        return this.post<TaskSnapshot>('tasks', {
            directory, choices: this.choices, title: '检查修复', content: '更新结果文件',
            bExecute: true, bBuild: true, bTest: true, profileRevision: saved.revision, repairLimit: 1
        }, 201);
    }

    public async wait(id: string, status: string): Promise<TaskSnapshot> {

        const deadline = Date.now() + 30000;
        let task = this.store.get(id);

        while (task.status !== status) {
            assert.ok(Date.now() < deadline, JSON.stringify(task.execution ?? task.preparation));
            await delay(40);
            task = this.store.get(id);
        }

        return task;
    }
}

function assertRepair(root: string, task: TaskSnapshot): void {

    const folder = join(root, 'node_modules', 'fixture');
    const calls = readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n');
    assert.deepEqual(calls, ['plan', 'plan_review', 'code', 'code_review', 'code', 'code_review']);
    const diagnosis = readFileSync(join(folder, 'diagnosis'), 'utf8');
    assert.match(diagnosis, /invalid-result/);
    assert.doesNotMatch(diagnosis, /private-fixture-value/);
    assert.doesNotMatch(JSON.stringify(task), /private-fixture-value/);
    assert.equal(readFileSync(join(root, 'project', 'result.txt'), 'utf8'), 'fixed');
    assert.ok(task.execution);
    assert.equal(task.execution.repairRound, 1);
}

async function confirmRecommendation(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    const { directory, choices } = fixture;
    mkdirSync(join(directory, 'Build'));
    writeFileSync(join(directory, 'MyGame.uproject'), '{"EngineAssociation": "5.4"}');
    const script = join(directory, 'Build', 'BuildEditor.bat');
    writeFileSync(script, '@echo build > trace\r\n');
    await using server = await fixture.start();
    const request = { directory, choices };
    await fixture.post('project/analyze', request, 400);
    assert.equal(existsSync(join(root.path, 'node_modules', 'fixture', 'calls')), false);
    const draft = await fixture.post<ProjectRecommendation>('project/analyze', { ...request, confirmed: true });
    assert.match(draft.rationale, /MyGame.uproject/);
    const initial = await fixture.post<ProfileInfo>('project/profile', { directory });
    assert.equal(initial.preset, 'unreal');
    assert.equal(initial.profile, undefined);
    const profile = { ...draft.profile, name: '手动调整' };
    const save = { directory, profile, expectedRevision: '' };
    await fixture.post('project/save', save, 400);
    const saved = await fixture.post<ProfileInfo>('project/save', { ...save, confirmed: true });
    const loaded = await fixture.post<ProfileInfo>('project/profile', { directory });
    assert.deepEqual(loaded.profile, profile);
    assert.equal(saved.revision, loaded.revision);
    const task = { ...request, bBuild: true, bExecute: true, title: '拒绝未确认的检查', content: '测试' };
    await fixture.post('tasks', { ...task, profileRevision: 'obsolete' }, 409);
    await fixture.post('tasks', { ...task, profile }, 400);
    await fixture.post('tasks', { ...task, repairLimit: 11 }, 400);
    writeFileSync(script, '@echo changed > trace\r\n');
    await fixture.post('tasks', { ...task, profileRevision: saved.revision }, 409);
    assert.equal(existsSync(join(directory, 'trace')), false);
}

async function repairFailure(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const pending = await fixture.submit();
    const completed = await fixture.wait(pending.id, 'completed');
    assertRepair(root.path, completed);
    assert.equal(readFileSync(join(fixture.directory, 'trace'), 'utf8'), 'BTBT');
}

async function exhaustRepairs(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    writeFileSync(join(fixture.directory, 'fail'), '');
    await using server = await fixture.start();
    const pending = await fixture.submit();
    const failed = await fixture.wait(pending.id, 'execution_failed');
    assertRepair(root.path, failed);
    assert.ok(failed.execution);
    assert.equal(failed.execution.stage, 'test');
    assert.match(failed.execution.message, /上限/);

    await fixture.post('tasks/' + failed.id + '/execute', { action: 'resume', expectedSequence: failed.sequence });
    const stopped = await fixture.wait(failed.id, 'execution_failed');
    assertRepair(root.path, stopped);
    assert.equal(readFileSync(join(fixture.directory, 'trace'), 'utf8'), 'BTBTT');
}

async function confirmChangedScript(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const replacement = "require('node:fs').appendFileSync('trace', 'T');";
    const update = "require('node:fs').writeFileSync('test.cjs', " + JSON.stringify(replacement) + ");";
    const fixture = new Fixture(root.path, build + '\n' + update);
    await using server = await fixture.start();
    const pending = await fixture.submit();
    const paused = await fixture.wait(pending.id, 'execution_failed');
    assert.ok(paused.execution);
    assert.ok(paused.execution.pendingHash);
    assert.equal(readFileSync(join(fixture.directory, 'trace'), 'utf8'), 'B');

    await fixture.post('tasks/' + paused.id + '/execute', { action: 'confirm_checks', expectedSequence: paused.sequence });
    const completed = await fixture.wait(paused.id, 'completed');
    assert.ok(completed.execution);
    assert.equal(completed.execution.pendingHash, undefined);
    assert.equal(completed.execution.profileHash, paused.execution.pendingHash);
    assert.equal(readFileSync(join(fixture.directory, 'trace'), 'utf8'), 'BBT');
}

test('模拟 Unreal 推荐经过独立确认才保存，过期配置和已变化的入口无法启动', confirmRecommendation);
test('自定义测试失败后仅交回脱敏诊断，修复经复审写入并重新构建和测试', repairFailure);
test('修复达到上限时保留已写入结果，继续执行只重试失败检查', exhaustRepairs);
test('构建改写测试入口后暂停，确认新脚本后重跑全部检查', confirmChangedScript);
