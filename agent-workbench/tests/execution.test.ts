import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CliRegistry } from '../server/cli/registry.js';
import { createWorkbenchServer } from '../server/http.js';
import { WorkbenchStore } from '../server/store.js';
import { agentKey } from '../shared/agents.js';
import { chooseModel, type CliChoice } from '../shared/cli.js';
import { canRetryFresh, type LiveOutput, type TaskSnapshot } from '../shared/contracts.js';
import { memberStates } from '../shared/member-status.js';
import { cliLimits, defaultTimeouts } from '../shared/timeouts.js';

const prefix = join(tmpdir(), 'workbench execution ');
const draft = { title: '工作流', content: '按要求交付结果' };
const script = String.raw`
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const args = process.argv.slice(2);
const marker = join(__dirname, 'pause');
const bStream = existsSync(join(__dirname, 'stream'));
const authorId = '019abcde-0123-7456-8abc-123456789abc';

function assignmentFor(executor) {

    return { member: executor.member, task: '处理子任务 ' + executor.member };
}

function memberIndex(contribution) {

    return contribution.member;
}

function waitForFile(path, model, session, result) {

    if (existsSync(path)) {
        setTimeout(waitForFile, 20, path, model, session, result);
    } else {
        respond(model, session, result);
    }
}

function respond(model, sessionId, text) {

    if (bStream) {
        const thread = sessionId === 'alpha-plan' ? authorId : sessionId;
        console.log(JSON.stringify({ type: 'thread.started', thread_id: thread, model }));
        console.log(JSON.stringify({ type: 'turn.started' }));
        console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }));
        console.log(JSON.stringify({ type: 'turn.completed' }));
    } else {
        console.log(JSON.stringify({ model, sessionId, text }));
    }
}

function perform(model, input) {

    const { stage, round, proof, title, reviews, feedback } = input;
    let session = args[3] ?? model + '-' + stage;

    if (stage === 'plan_review' || stage === 'code_review') {
        session += '-' + randomUUID();

        if (title === '复用复审会话') {
            if (model === 'beta') {
                session = model + '-shared-review';
            }
        }
    }

    const record = {
        stage, round, model, args, cwd: process.cwd(), reviews, feedback, memberInstructions: input.memberInstructions,
        duty: input.duty, assignment: input.assignment, contributions: input.contributions, instructions: input.instructions,
        question: input.question, canAdjust: input.canAdjust, history: input.history,
        reuse: input.reuse, bFull: typeof input.requirement === 'string'
    };
    appendFileSync(join(__dirname, 'calls'), JSON.stringify(record) + '\n');

    const reply = { proof };

    if (proof) {
        const memo = join(__dirname, session + '.receipt');

        if (input.reuse) {
            reply.previousProof = title === '上下文丢失' ? '' : readFileSync(memo, 'utf8');
        }

        writeFileSync(memo, proof);
    }

    if (stage === 'plan') {
        reply.plan = '方案 ' + round;
    } else if (stage === 'code') {
        reply.result = '成果 ' + round;
        reply.changes = [{ path: 'src/demo.txt', before: 'old', after: 'new' + round }];

        if (reply.previousProof === '') {
            reply.changes[0].after = '不应采纳';
        }

        if (input.duty === 'delegate') {
            reply.assignments = input.executors.map(assignmentFor);

            if (title === '无效分工') {
                reply.assignments[0].member = 0;
            }
        } else if (input.duty === 'execute') {
            reply.result = model + ' 已完成 ' + input.assignment;
            reply.changes[0].after = model;
        } else if (input.duty === 'integrate') {
            const members = input.contributions.map(memberIndex).sort();
            reply.changes[0].after = '整合' + members.join(',');
        } else if (input.instructions.length) {
            reply.changes[0].after = input.instructions.at(-1);
        }

        if (title === '文件整理') {
            reply.changes = [
                { operation: 'rename', path: 'src/demo.txt', destination: 'src/new.txt' },
                { operation: 'delete', path: 'obsolete.txt' }
            ];
        }
    } else {
        reply.verdict = 'accept';
        reply.reason = '核对 ' + model + ' ' + stage;

        if (round === 1) {
            if (title === '退回') {
                if (model === 'beta') {
                    reply.verdict = 'revise';
                }
            }
        }
    }

    let bPausePlan = false;

    if (title === '断点续接') {
        if (stage === 'plan') {
            bPausePlan = existsSync(marker);
        }
    }

    if (input.canAdjust !== undefined) {
        const question = input.question;
        let action = 'answer';

        if (question === '改成离线模式') {
            action = 'adjust';
        } else if (question === '换个方式呢') {
            action = 'clarify';
        }

        const answer = JSON.stringify({ action, answer: action + ' / ' + question });
        waitForFile(marker + '.lead', model, model + '-talk-' + input.history.length, answer);
    } else if (typeof input.question === 'string') {
        respond(model, model + '-chat', input.member + ' / ' + input.question);
    } else if (input.duty === 'execute') {
        if (title === '重试分工提案') {
            let text = '只供核对的说明。\n\n' + JSON.stringify(reply);

            if (model === 'delta') {
                if (existsSync(marker)) {
                    text += '\n' + JSON.stringify(reply);
                }
            }

            respond(model, session, text);
        } else if (model === 'beta') {
            waitForFile(marker, model, session, JSON.stringify(reply));
        } else {
            respond(model, session, JSON.stringify(reply));
        }
    } else if (title === '消息与写入') {
        let bPending = false;

        if (stage === 'code_review') {
            bPending = model === 'beta';
        }

        if (bPending) {
            waitForFile(marker, model, session, JSON.stringify(reply));
        } else {
            respond(model, session, JSON.stringify(reply));
        }
    } else if (bPausePlan) {
        console.error(JSON.stringify({ type: 'thread.started', thread_id: '019abcde-0123-7456-8abc-123456789aaa' }));
        process.stdout.write('{"type":"thread.started","thread_id":"');
        setTimeout(console.log, 60, authorId + '"}');
        setTimeout(process.exit, 30000, 1);
    } else if (stage === 'code_review') {
        if (title === '两人复审失败') {
            if (model === 'beta') {
                respond(model, session, 'private-response');
            } else {
                respond(model, session, JSON.stringify({ ...reply, proof: 'private-proof' }));
            }
        } else if (title === '复用执行会话') {
            respond(model, 'beta-code', JSON.stringify(reply));
        } else if (model === 'gamma') {
            waitForFile(marker + '.review', model, session, JSON.stringify(reply));
        } else if (existsSync(marker)) {
            setTimeout(process.exit, 30000, 1);
        } else if (title === '模型错误') {
            respond('unexpected', session, JSON.stringify(reply));
        } else if (title === '错版') {
            respond(model, session, JSON.stringify({ ...reply, proof: 'other' }));
        } else if (title === '串话') {
            respond(model, 'alpha-plan', JSON.stringify(reply));
        } else {
            respond(model, session, JSON.stringify(reply));
        }
    } else {
        respond(model, session, JSON.stringify(reply));
    }
}

if (args[0] === '--version') {
    console.log('v1.0.0');
} else if (args[0] === '--help') {
    console.log('--model --resume');
} else {
    const prompt = readFileSync(0, 'utf8').trim() || args.at(-1);

    if (prompt.startsWith('Output exactly')) {
        respond(args[1], 'verification', prompt.split(' ').pop());
    } else if (prompt.includes('\n请读取此次材料文件 ')) {
        const path = prompt.split('\n请读取此次材料文件 ').at(-1);
        perform(args[1], JSON.parse(readFileSync(path, 'utf8')));
    } else {
        perform(args[1], JSON.parse(prompt.split('\n').at(-1)));
    }
}
`;

interface Call {
    reuse?: string[];

    bFull: boolean;

    duty?: string;

    assignment?: string;

    contributions?: object[];

    instructions?: string[];

    question?: string;

    canAdjust?: boolean;

    history?: object[];

    memberInstructions?: string[];

    stage: string;

    round: number;

    model: string;

    cwd: string;

    args: string[];

    reviews: object[];

    feedback: string;
}

class Fixture {
    public readonly saved: string;

    public readonly store: WorkbenchStore;

    public readonly choices: CliChoice[];

    public readonly directory: string;

    public readonly file: string;

    public readonly pause: string;

    private readonly callsFile: string;

    private origin = '';

    public constructor(root: string, bArgument = false, bStream = false, bLargeTeam = false) {

        this.saved = join(root, 'Saved');
        this.store = new WorkbenchStore(this.saved);
        const folder = join(root, 'node_modules', 'fixture');
        mkdirSync(folder, { recursive: true });
        this.pause = join(folder, 'pause');
        this.callsFile = join(folder, 'calls');
        writeFileSync(join(folder, 'mock.cjs'), script);
        const executable = join(root, 'mock.cmd');
        writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\mock.cjs" %*');

        this.directory = join(root, '项目 文件');
        mkdirSync(join(this.directory, 'src'), { recursive: true });
        this.file = join(this.directory, 'src', 'demo.txt');
        writeFileSync(this.file, 'old');

        const path = join(this.saved, 'Core', 'cli-configs.json');
        writeFileSync(path, JSON.stringify({ schema: 1, entries: [] }));
        const prompt = bArgument ? ['{prompt}'] : [];
        const format = bStream ? 'codex' : 'json';

        if (bStream) {
            writeFileSync(join(folder, 'stream'), '');
        }

        const additional = bLargeTeam ? [{ provider: 'mock', model: 'delta' }, { provider: 'mock', model: 'epsilon' }] : [];
        const { config } = new CliRegistry(this.saved).save({
            id: '', revision: 0, name: '模拟执行', template: 'custom', format, executable,
            versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}', ...prompt],
            resumeArgs: ['--model', '{model}', '--resume', '{session}', ...prompt],
            models: [
                { provider: 'mock', model: 'alpha', agentName: '主办' },
                { provider: 'mock', model: 'beta' },
                { provider: 'mock', model: 'gamma' },
                ...additional
            ]
        });
        this.choices = config.models.map(chooseModel.bind(null, config));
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

    public async post(path: string, input: object, status = 200): Promise<TaskSnapshot> {

        const response = await fetch(this.origin + '/api/tasks' + path, {
            method: 'POST', headers: { Origin: this.origin, 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        });
        const body = await response.json();
        assert.equal(response.status, status, JSON.stringify(body));

        return body as TaskSnapshot;
    }

    public async output(id: string): Promise<LiveOutput> {

        const response = await fetch(this.origin + '/api/tasks/' + id + '/stream', {
            headers: { Origin: this.origin }, signal: AbortSignal.timeout(5000)
        });
        assert.equal(response.status, 200);
        assert.ok(response.body);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let data = '';

        try {
            while (!data.includes('\n\n')) {
                const chunk = await reader.read();
                assert.ok(!chunk.done);
                data += chunk.value;
            }
        } finally {
            await reader.cancel();
        }

        return JSON.parse(data.split('\n')[1].slice('data: '.length));
    }

    public async submit(title: string): Promise<TaskSnapshot> {

        return this.post('', { ...draft, title, choices: this.choices, bExecute: true, directory: this.directory }, 201);
    }

    public async wait(id: string, status: string, count = 0): Promise<TaskSnapshot> {

        const deadline = Date.now() + 20000;
        let task = this.store.get(id);

        while (true) {
            if (task.status === status) {
                if (this.calls().length >= count) {
                    break;
                }
            }

            assert.ok(Date.now() < deadline, JSON.stringify(task.execution ?? task.preparation));
            await delay(35);
            task = this.store.get(id);
        }

        return task;
    }

    public calls(): Call[] {

        const list: Call[] = [];

        if (existsSync(this.callsFile)) {
            for (const line of readFileSync(this.callsFile, 'utf8').trim().split('\n')) {
                list.push(JSON.parse(line));
            }
        }

        return list;
    }
}

function identify(call: Call): string {

    return call.model + '/' + call.stage;
}

function assertRounds(calls: Call[], stages: string[]): void {

    assert.equal(calls.length, stages.length * 3);

    for (const [round, stage] of stages.entries()) {
        const start = round * 3;
        assert.equal(identify(calls[start]), 'alpha/' + stage);
        const reviews = calls.slice(start + 1, start + 3).map(identify).sort();
        assert.deepEqual(reviews, ['beta/' + stage + '_review', 'gamma/' + stage + '_review']);
    }
}

async function reviseBothStages(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const pending = await fixture.submit('退回');
    const task = await fixture.wait(pending.id, 'completed');
    assert.ok(task.execution);
    assert.equal(task.execution.plan, '方案 2');
    assert.equal(task.execution.result, '成果 2');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new2');
    const calls = fixture.calls();
    assertRounds(calls, ['plan', 'plan', 'code', 'code']);

    for (const [index, call] of calls.entries()) {
        assert.equal(call.cwd, fixture.directory);

        if (call.model === 'alpha') {
            if (index > 0) {
                assert.deepEqual(call.args.slice(2), ['--resume', 'alpha-plan']);
            }
        } else {
            assert.equal(call.args.length, 2);
            assert.deepEqual(call.reviews, []);
        }
    }

    assert.equal(calls[3].reviews.length, 2);
    assert.equal(calls[9].reviews.length, 2);
    assert.match(JSON.stringify(task.events), /gamma-code_review/);
    assert.deepEqual(new WorkbenchStore(fixture.saved).get(task.id), task);
}

async function resumeMaterials(bLost: boolean): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path, bLost);
    await using server = await fixture.start();
    const title = bLost ? '上下文丢失' : '连续执行';
    const pending = await fixture.post('', {
        title, content: '长文执行需求。'.repeat(500), choices: fixture.choices.slice(0, 2),
        bExecute: true, directory: fixture.directory
    }, 201);
    const done = await fixture.wait(pending.id, 'completed');
    const calls = fixture.calls();
    assert.equal(calls.length, bLost ? 5 : 4);
    assert.ok(done.execution);
    assert.ok(done.execution.startedAt);
    assert.ok(done.execution.durationMs);
    assert.deepEqual(calls[2].reuse, ['requirement', 'plan']);
    assert.equal(calls[2].bFull, false);
    assert.equal(calls[1].bFull, true);
    assert.equal(calls[calls.length - 1].bFull, true);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new1');

    if (bLost) {
        assert.equal(calls[3].bFull, true);
        assert.equal(calls[3].args.includes('--resume'), false);
    }

    const recorded = [];

    for (const event of done.events) {
        for (const message of event.messages ?? []) {
            recorded.push(...(message.calls ?? []));
        }
    }

    assert.equal(recorded.length, calls.length);
    assert.equal(recorded[2].bDelta, true);
    assert.ok(recorded[2].materialBytes < recorded[0].materialBytes);
    assert.doesNotMatch(JSON.stringify(done), /previousProof|不应采纳/);
}

async function decideAtLimit(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    fixture.store.saveSettings({ planReviewLimit: 1, codeReviewLimit: 1 });
    await using server = await fixture.start();
    const pending = await fixture.submit('退回');
    const path = '/' + pending.id + '/execute';
    const plan = await fixture.wait(pending.id, 'awaiting_review');
    assert.equal(fixture.calls().length, 3);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    fixture.store.saveSettings({ planReviewLimit: 3, codeReviewLimit: 3 });
    const decision = { expectedSequence: plan.sequence, action: 'revise', feedback: '保留现有格式' };
    await fixture.post(path, { ...decision, feedback: '' }, 400);
    await fixture.post(path, decision);
    await fixture.post(path, decision, 409);

    const code = await fixture.wait(plan.id, 'awaiting_review', 9);
    assert.equal(fixture.calls()[3].feedback, decision.feedback);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    assert.ok(code.execution);
    assert.equal(code.execution.stage, 'code_review');
    await fixture.post(path, { expectedSequence: code.sequence, action: 'accept' });

    await fixture.wait(code.id, 'completed');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new1');
    assert.equal(fixture.calls().length, 9);
}

async function continuePastLimit(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    const saved = { planReviewLimit: 1, codeReviewLimit: 1, bContinuousPlanReview: true, bContinuousResultReview: true };
    fixture.store.saveSettings(saved);
    await using server = await fixture.start();
    const pending = await fixture.submit('退回');
    const path = '/' + pending.id + '/execute';
    const code = await fixture.wait(pending.id, 'awaiting_review');
    assert.ok(code.execution);
    assert.equal(code.execution.stage, 'code_review');
    assert.match(code.execution.message, /代码复审达到上限/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    assertRounds(fixture.calls(), ['plan', 'plan', 'code']);

    const command = { action: 'continue_review', expectedSequence: code.sequence };
    const next = await fixture.post(path, command);
    assert.ok(next.execution);
    assert.equal(next.execution.stage, 'code');
    assert.equal(next.execution.round, 2);
    assert.deepEqual(next.execution.reviews, code.execution.reviews);
    await fixture.post(path, command, 409);
    const done = await fixture.wait(code.id, 'completed');
    assert.ok(done.execution);
    assert.deepEqual(done.execution.settings, { ...saved, bContinuousCodeReview: true });
    assert.deepEqual(new WorkbenchStore(fixture.saved).get(code.id), done);
    assert.deepEqual(fixture.store.readSettings(), saved);
    const calls = fixture.calls();
    assertRounds(calls, ['plan', 'plan', 'code', 'code']);
    assert.equal(calls[9].reviews.length, 2);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new2');
}

async function switchPausedReviewMode(bEnable: boolean): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    const settings = { planReviewLimit: 1, codeReviewLimit: 1, bContinuousPlanReview: true, bContinuousCodeReview: !bEnable };
    fixture.store.saveSettings(settings);
    await using server = await fixture.start();
    writeFileSync(fixture.pause, '');
    const pending = await fixture.submit('退回');
    const base = '/' + pending.id;
    const deadline = Date.now() + 15000;
    let task = await fixture.wait(pending.id, 'running', 9);
    assert.ok(task.execution);

    while (!task.execution.reviews.length) {
        assert.ok(Date.now() < deadline);
        await delay(30);
        task = fixture.store.get(pending.id);
        assert.ok(task.execution);
    }

    assert.equal(task.execution.stage, 'code_review');
    const stopped = await fixture.post(base + '/interrupt', { expectedSequence: task.sequence, confirmed: true });
    assert.equal(stopped.status, 'execution_interrupted');
    assert.ok(stopped.execution);
    assert.deepEqual(stopped.execution.settings, settings);
    const resume = { expectedSequence: stopped.sequence, action: bEnable ? 'resume_continuous' : 'resume_limited' };
    const path = base + '/execute';
    const same = bEnable ? 'resume_limited' : 'resume_continuous';
    await fixture.post(path, { ...resume, action: same }, 409);
    await fixture.post(path, { ...resume, action: 'continue_review' }, 409);
    unlinkSync(fixture.pause);
    await fixture.post(path, resume);
    const next = await fixture.wait(task.id, bEnable ? 'completed' : 'awaiting_review', 10);
    assert.ok(next.execution);
    assert.equal(next.execution.round, bEnable ? 2 : 1);
    assert.deepEqual(next.execution.settings, { ...settings, bContinuousCodeReview: bEnable });
    assert.deepEqual(fixture.store.readSettings(), settings);
    assert.equal(identify(fixture.calls()[9]), 'beta/code_review');
    assert.equal(readFileSync(fixture.file, 'utf8'), bEnable ? 'new2' : 'old');
}

async function interruptAndResume(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    writeFileSync(fixture.pause, '');
    const pending = await fixture.submit('中断复审');
    let task = await fixture.wait(pending.id, 'running', 6);
    const deadline = Date.now() + 10000;
    assert.ok(task.execution);

    // beta 被暂停，gamma 必须能并发完成，且中断后不得重跑。
    while (task.execution.reviews.length === 0) {
        assert.ok(Date.now() < deadline, '未收到并行复审结果');
        await delay(30);
        task = fixture.store.get(pending.id);
        assert.ok(task.execution);
    }

    assert.equal(task.execution.reviews[0].member, 2);
    const base = '/' + task.id;
    const data = { expectedSequence: task.sequence };
    await fixture.post(base + '/interrupt', data, 400);
    await fixture.post(base + '/execute', { ...data, action: 'start' }, 409);
    const stopped = await fixture.post(base + '/interrupt', { ...data, confirmed: true });
    assert.equal(stopped.status, 'execution_interrupted');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    await fixture.post(base + '/execute', { expectedSequence: stopped.sequence, action: 'retry_fresh' }, 409);

    unlinkSync(fixture.pause);
    writeFileSync(fixture.file, 'user old');
    const resume = { expectedSequence: stopped.sequence, action: 'resume', directory: fixture.saved };
    await fixture.post(base + '/execute', resume);
    const failed = await fixture.wait(task.id, 'execution_failed');
    assert.ok(failed.execution);
    assert.equal(failed.execution.stage, 'apply');
    assert.equal(failed.execution.failedAgentIds, undefined);
    assert.equal(failed.execution.directory, fixture.directory);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'user old');
    assert.deepEqual(fixture.calls().slice(6).map(identify), ['beta/code_review']);

    await fixture.post(base + '/execute', { expectedSequence: failed.sequence, action: 'regenerate' });
    await fixture.wait(task.id, 'completed');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'user new1');
    assertRounds(fixture.calls().slice(7), ['code']);
}

async function waitForPeer(fixture: Fixture): Promise<TaskSnapshot> {

    writeFileSync(fixture.pause, '');
    const pending = await fixture.submit('调整团队');
    let task = await fixture.wait(pending.id, 'running', 6);
    const deadline = Date.now() + 10000;
    assert.ok(task.execution);

    while (task.execution.reviews.length === 0) {
        assert.ok(Date.now() < deadline, '未收到 gamma 复审结果');
        await delay(30);
        task = fixture.store.get(pending.id);
        assert.ok(task.execution);
    }

    assert.equal(task.execution.stage, 'code_review');
    assert.equal(task.execution.reviews[0].member, 2);
    assert.ok(task.bindings);
    const output = await fixture.output(task.id);
    assert.equal(output.sequence, task.sequence);
    assert.deepEqual(output.busyAgentIds, [agentKey(task.bindings[1])]);
    assert.equal(memberStates(task, output)[2].status, 'idle');

    return task;
}

async function switchReadyRole(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const pending = await fixture.post('', { ...draft, choices: fixture.choices }, 201);
    const ready = await fixture.wait(pending.id, 'ready');
    assert.ok(ready.bindings);
    assert.ok(ready.choices);
    const path = '/' + ready.id + '/agents';
    const command = { expectedSequence: ready.sequence, action: 'role', member: 1, bExecutor: true, confirmed: true };

    await fixture.post(path, { ...command, member: 0 }, 400);
    await fixture.post(path, { ...command, bExecutor: 'true' }, 400);
    await fixture.post(path, { ...command, bExecutor: undefined }, 400);
    await fixture.post(path, { ...command, confirmed: false }, 400);
    assert.deepEqual(fixture.store.get(ready.id), ready);

    const changed = await fixture.post(path, command);
    assert.equal(changed.status, 'ready');
    assert.equal(changed.execution, undefined);
    assert.deepEqual(changed.bindings, [
        ready.bindings[0], { ...ready.bindings[1], bExecutor: true }, ready.bindings[2]
    ]);
    assert.deepEqual(changed.choices, [
        ready.choices[0], { ...ready.choices[1], bExecutor: true }, ready.choices[2]
    ]);

    await fixture.post(path, { ...command, bExecutor: false }, 409);
    const restored = await fixture.post(path, { ...command, expectedSequence: changed.sequence, bExecutor: false });
    assert.equal(restored.status, 'ready');
    assert.equal(restored.execution, undefined);
    assert.deepEqual(restored.bindings, ready.bindings);
    assert.deepEqual(restored.choices, ready.choices);
    assert.deepEqual(fixture.calls(), []);
}

async function switchDuringCodeReview(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const task = await waitForPeer(fixture);
    const path = '/' + task.id + '/agents';
    const command = { expectedSequence: task.sequence, action: 'role', member: 1, bExecutor: true, confirmed: true };
    const reviewMarker = fixture.pause + '.review';
    writeFileSync(reviewMarker, '');

    const changed = await fixture.post(path, command);
    assert.ok(changed.execution);
    assert.equal(changed.execution.stage, 'code');
    assert.deepEqual(changed.execution.reviews, []);
    assert.deepEqual(changed.execution.changes, []);
    unlinkSync(fixture.pause);

    const reviewing = await fixture.wait(task.id, 'running', 10);
    assert.ok(reviewing.execution);
    assert.equal(reviewing.execution.stage, 'code_review');
    assert.deepEqual(reviewing.execution.reviews, []);
    assert.equal(reviewing.execution.changes[0].after, '整合1');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    const calls = fixture.calls().slice(6);
    assert.deepEqual(calls.map(identify), ['alpha/code', 'beta/code', 'alpha/code', 'gamma/code_review']);
    assert.equal(calls[0].duty, 'delegate');
    assert.equal(calls[1].duty, 'execute');
    assert.equal(calls[2].duty, 'integrate');

    unlinkSync(reviewMarker);
    const done = await fixture.wait(task.id, 'completed');
    assert.equal(readFileSync(fixture.file, 'utf8'), '整合1');
    await fixture.post(path, { ...command, expectedSequence: done.sequence, bExecutor: false }, 409);
}

async function switchAfterSelfReview(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    fixture.store.saveSettings({ planReviewLimit: 1, codeReviewLimit: 1 });
    await using server = await fixture.start();

    // beta 在首轮退回方案，保留主办自审回执，等待用户处理。
    const choices = [fixture.choices[1], { ...fixture.choices[2], bExecutor: true }];
    const pending = await fixture.post('', {
        ...draft, title: '退回', choices, bExecute: true, directory: fixture.directory
    }, 201);
    const paused = await fixture.wait(pending.id, 'awaiting_review');
    assert.ok(paused.execution);
    assert.equal(paused.execution.stage, 'plan_review');
    assert.equal(paused.execution.reviews[0].member, 0);

    const base = '/' + paused.id;
    const command = { expectedSequence: paused.sequence, action: 'role', member: 1, bExecutor: false, confirmed: true };
    const changed = await fixture.post(base + '/agents', command);
    assert.equal(changed.status, 'execution_interrupted');
    assert.ok(changed.execution);
    assert.equal(changed.execution.stage, 'plan_review');
    assert.deepEqual(changed.execution.reviews, []);
    assert.deepEqual(fixture.calls().map(identify), ['beta/plan', 'beta/plan_review']);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');

    await fixture.post(base + '/execute', { expectedSequence: changed.sequence, action: 'resume' });
    await fixture.wait(paused.id, 'completed');
    assert.deepEqual(fixture.calls().slice(2).map(identify), ['gamma/plan_review', 'beta/code', 'gamma/code_review']);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new1');
}

async function replaceReviewer(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const task = await waitForPeer(fixture);
    const path = '/' + task.id + '/agents';
    const command = {
        expectedSequence: task.sequence, action: 'replace', member: 1, choice: fixture.choices[0], confirmed: true,
        verifiedOnly: true
    };

    await fixture.post(path, { ...command, confirmed: false }, 400);
    assert.deepEqual(fixture.store.get(task.id), task);
    unlinkSync(fixture.pause);
    const changed = await fixture.post(path, command);
    assert.ok(changed.bindings);
    assert.equal(changed.bindings[1].verification.model, 'alpha');
    assert.equal(changed.bindings[2].verification.model, 'gamma');
    assert.ok(changed.bindings[1].agentId);
    assert.notEqual(changed.bindings[1].agentId, changed.bindings[0].agentId);
    assert.equal(changed.events[task.events.length].kind, 'team');
    await fixture.post(path, command, 409);

    const done = await fixture.wait(task.id, 'completed');
    const calls = fixture.calls().slice(6);
    assert.deepEqual(calls.map(identify), ['alpha/code_review']);
    assert.deepEqual(calls[0].args, ['--model', 'alpha']);
    assert.match(JSON.stringify(done.events), /alpha-code_review/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new1');
}

async function chatDuringReview(fixture: Fixture, task: TaskSnapshot): Promise<TaskSnapshot> {

    const path = '/' + task.id + '/agents';
    const command = { expectedSequence: task.sequence, action: 'chat', member: 1, text: '进度如何？', confirmed: true };
    const sent = await fixture.post(path, command);
    const question = sent.events.at(-1);
    assert.ok(question);
    assert.equal(question.kind, 'agent_chat');
    assert.ok(question.messages);
    assert.deepEqual(sent.chattingAgentIds, [question.messages[0].agentId]);
    assert.equal(fixture.store.get(task.id).chattingAgentIds, undefined);
    const requestId = question.messages[0].requestId;
    assert.ok(requestId);

    let reply = sent;
    const deadline = Date.now() + 10000;

    while (reply.sequence === sent.sequence) {
        assert.ok(Date.now() < deadline, '未收到对话回复');
        await delay(30);
        reply = fixture.store.get(task.id);
    }

    const answer = reply.events.at(-1);
    assert.ok(answer);
    assert.equal(answer.kind, 'agent_chat');
    assert.ok(answer.messages);
    assert.equal(answer.messages[0].role, 'agent');
    assert.equal(answer.messages[0].requestId, requestId);
    assert.equal(answer.messages[0].text, '1 / 进度如何？');
    assert.equal(reply.status, 'running');
    assert.deepEqual(reply.execution, task.execution);

    return reply;
}

async function directReviewer(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const task = await waitForPeer(fixture);
    const reply = await chatDuringReview(fixture, task);
    const command = {
        expectedSequence: reply.sequence, action: 'instruct', member: 1, text: '核查编码格式', confirmed: true
    };

    unlinkSync(fixture.pause);
    await fixture.post('/' + task.id + '/agents', command);
    await fixture.wait(task.id, 'completed');
    const calls = fixture.calls();
    assert.equal(calls.length, 8);
    assert.equal(calls[6].model, 'beta');
    assert.notEqual(calls[6].cwd, fixture.directory);
    assert.equal(identify(calls[7]), 'beta/code_review');
    assert.deepEqual(calls[7].memberInstructions, [command.text]);
}

async function removeLastPending(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const task = await waitForPeer(fixture);
    const base = '/' + task.id;
    const paused = await fixture.post(base + '/interrupt', { expectedSequence: task.sequence, confirmed: true });
    const command = { expectedSequence: paused.sequence, action: 'remove', member: 1, confirmed: true };
    const edited = await fixture.post(base + '/agents', command);
    assert.equal(edited.status, 'awaiting_review');
    assert.ok(edited.execution);
    assert.equal(edited.execution.stage, 'code_review');
    assert.equal(edited.execution.reviews.length, 1);
    assert.equal(edited.execution.reviews[0].member, 1);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    assert.equal(fixture.calls().length, 6);
}

async function removePausedReviewer(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const task = await waitForPeer(fixture);
    const base = '/' + task.id;
    const paused = await fixture.post(base + '/interrupt', { expectedSequence: task.sequence, confirmed: true });
    const command = { expectedSequence: paused.sequence, action: 'remove', member: 2, confirmed: true };
    const edited = await fixture.post(base + '/agents', command);
    assert.equal(edited.status, 'execution_interrupted');
    assert.ok(edited.bindings);
    assert.equal(edited.bindings.length, 2);
    assert.ok(edited.execution);
    assert.deepEqual(edited.execution.reviews, []);
    assert.equal(fixture.calls().length, 6);

    unlinkSync(fixture.pause);
    await fixture.post(base + '/execute', { expectedSequence: edited.sequence, action: 'resume' });
    await fixture.wait(task.id, 'completed');
    assert.deepEqual(fixture.calls().slice(6).map(identify), ['beta/code_review']);
}

async function confirmFileOperations(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const obsolete = join(fixture.directory, 'obsolete.txt');
    const destination = join(fixture.directory, 'src', 'new.txt');
    writeFileSync(obsolete, 'will remove');
    const pending = await fixture.submit('文件整理');
    const review = await fixture.wait(pending.id, 'awaiting_review');
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    assert.equal(readFileSync(obsolete, 'utf8'), 'will remove');
    assert.equal(existsSync(destination), false);

    await fixture.post('/' + review.id + '/execute', { action: 'accept', expectedSequence: review.sequence });
    await fixture.wait(review.id, 'completed');
    assert.equal(readFileSync(destination, 'utf8'), 'old');
    assert.equal(existsSync(obsolete), false);
    assert.equal(existsSync(fixture.file), false);
}

async function resumeChecks(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const choices = fixture.choices.slice(0, 2);
    const submission = { ...draft, choices, bExecute: true, bBuild: true, bTest: true };
    await fixture.post('', submission, 400);

    const scripts = { build: 'node build.cjs', test: 'node test.cjs' };
    const directory = fixture.directory;
    const testScript = join(directory, 'test.cjs');
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, scripts }));
    writeFileSync(join(directory, 'build.cjs'), "require('node:fs').appendFileSync('builds', '1');");
    writeFileSync(testScript, "console.error('expected-failure token=not-for-history'); process.exitCode = 1;");
    const pending = await fixture.post('', { ...submission, directory }, 201);
    const failed = await fixture.wait(pending.id, 'execution_failed');
    assert.ok(failed.execution);
    assert.equal(failed.execution.stage, 'test');
    assert.match(failed.execution.message, /expected-failure/);
    assert.doesNotMatch(JSON.stringify(failed), /not-for-history/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'new1');

    writeFileSync(testScript, "console.log('checks passed');");
    writeFileSync(fixture.file, 'user changes');
    await fixture.post('/' + failed.id + '/execute', { action: 'resume', expectedSequence: failed.sequence });
    const conflict = await fixture.wait(failed.id, 'execution_failed');
    assert.ok(conflict.execution);
    assert.match(conflict.execution.message, /版本不一致/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'user changes');

    writeFileSync(fixture.file, 'new1');
    await fixture.post('/' + failed.id + '/execute', { action: 'resume', expectedSequence: conflict.sequence });
    const completed = await fixture.wait(failed.id, 'completed');
    assert.match(JSON.stringify(completed.events), /checks passed/);
    assert.equal(readFileSync(join(directory, 'builds'), 'utf8'), '1');
    assert.equal(fixture.calls().length, 4);
}

async function validateReceipts(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const choices = fixture.choices;
    const submission = { ...draft, bExecute: true, choices };
    await fixture.post('', { ...submission, choices: [] }, 400);
    await fixture.post('', { ...submission, directory: fixture.saved }, 400);
    assert.equal(fixture.store.list().length, 0);

    const failures = new Map([['错版', /回执/], ['模型错误', /实际模型/], ['串话', /主办会话/], ['复用复审会话', /历史会话/]]);

    for (const [title, message] of failures) {
        const pending = await fixture.submit(title);
        const failed = await fixture.wait(pending.id, 'execution_failed');
        assert.ok(failed.execution);
        assert.match(failed.execution.message, message);
        assert.equal(failed.execution.stage, 'code_review');
        assert.ok(failed.bindings);
        assert.deepEqual(failed.execution.failedAgentIds, [agentKey(failed.bindings[1])]);
        const [lead, first, second] = memberStates(failed);
        assert.deepEqual([lead.status, first.status, second.status], ['idle', 'error', 'idle']);
        assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    }
}

async function identifyFailedReviewers(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const pending = await fixture.submit('两人复审失败');
    const failed = await fixture.wait(pending.id, 'execution_failed');
    assert.ok(failed.execution);
    const { message, failedAgentIds } = failed.execution;
    assert.ok(failedAgentIds);
    assert.equal(failedAgentIds.length, 2);
    assert.match(message, /代码复审 · 第 1 轮/);
    assert.match(message, /复审1 · beta[^\n]*JSON/);
    assert.match(message, /复审2 · gamma[^\n]*回执/);
    assert.ok(message.indexOf('beta') < message.indexOf('gamma'));
    assert.doesNotMatch(message, /private-response|private-proof/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
}

test('并发复审失败时按成员顺序显示每个原因，隐藏回复和校验码', identifyFailedReviewers);

async function fileHandoff(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path, true);
    await using server = await fixture.start();
    const pending = await fixture.submit('文件交接');
    await fixture.wait(pending.id, 'completed');

    for (const call of fixture.calls()) {
        const prompt = call.args.at(-1);
        assert.ok(prompt);
        assert.doesNotMatch(prompt, /按要求交付结果/);
        const path = prompt.split('\n请读取此次材料文件 ').at(-1);
        assert.ok(path);
        assert.match(path, /request\.json$/);
        assert.equal(existsSync(path), false);
    }
}

async function resumeAfterRestart(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    const server = await fixture.start();
    let task: TaskSnapshot;

    try {
        writeFileSync(fixture.pause, '');
        const choices = fixture.choices.slice(0, 1);
        const pending = await fixture.post('', { ...draft, choices }, 201);
        const ready = await fixture.wait(pending.id, 'ready');
        assert.equal(fixture.calls().length, 0);
        const start = { expectedSequence: ready.sequence, action: 'start' };
        await fixture.post('/' + ready.id + '/execute', start);
        task = await fixture.wait(ready.id, 'running', 4);
        assert.match(JSON.stringify(task.events), /单模型自审/);
    } finally {
        await server[Symbol.asyncDispose]();
    }

    const stopped = await fixture.wait(task.id, 'execution_interrupted');
    assert.ok(stopped.execution);
    assert.equal(stopped.execution.stage, 'code_review');
    // 模拟上次服务来不及记录中断，启动时不得自动重放模型请求。
    fixture.store.execution(task.id, stopped.sequence, 'running', stopped.execution, []);
    unlinkSync(fixture.pause);

    await using restarted = await fixture.start();
    const pending = fixture.store.get(task.id);
    assert.equal(pending.status, 'execution_interrupted');
    assert.equal(fixture.calls().length, 4);
    await fixture.post('/' + task.id + '/execute', { expectedSequence: pending.sequence, action: 'resume' });
    const completed = await fixture.wait(task.id, 'completed');
    assert.ok(completed.execution);
    assert.equal(completed.execution.directory, '');
    assert.deepEqual(completed.execution.changes, []);
    assert.equal(fixture.calls().length, 5);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
}

function stageLimits(): void {

    const custom = { ...defaultTimeouts, verification: 7, code_review: 6, idle: 6 };
    const unlimited = { totalMs: 0, idleMs: 0 };

    for (const stage of ['verification', 'plan', 'plan_review', 'code', 'code_review']) {
        assert.deepEqual(cliLimits(stage), unlimited);
        assert.deepEqual(cliLimits(stage, custom), unlimited);
        assert.deepEqual(cliLimits(stage, { ...custom, idle: 0 }), unlimited);
    }

    assert.throws(cliLimits.bind(null, 'idle'), /阶段/);
    assert.throws(cliLimits.bind(null, 'unknown'), /阶段/);
}

async function resumeStreamingAuthor(bFresh: boolean): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path, false, true);
    const session = '019abcde-0123-7456-8abc-123456789abc';
    const server = await fixture.start();
    let stopped: TaskSnapshot;

    try {
        writeFileSync(fixture.pause, '');
        const pending = await fixture.submit('断点续接');
        let task = await fixture.wait(pending.id, 'running', 1);
        const deadline = Date.now() + 5000;
        assert.ok(task.execution);

        while (!task.execution.authorSession) {
            assert.ok(Date.now() < deadline, '没有提前保存会话编号');
            await delay(30);
            task = fixture.store.get(pending.id);
            assert.ok(task.execution);
        }

        assert.equal(task.execution.authorSession, session);
        assert.equal(task.execution.plan, '');
        assert.equal(task.execution.stage, 'plan');
        stopped = await fixture.post('/' + task.id + '/interrupt', { expectedSequence: task.sequence, confirmed: true });
        assert.equal(stopped.status, 'execution_interrupted');
    } finally {
        await server[Symbol.asyncDispose]();
    }

    unlinkSync(fixture.pause);
    const timeouts = { ...defaultTimeouts, plan: 45, idle: 0 };
    fixture.store.saveSettings({ planReviewLimit: 2, codeReviewLimit: 1, timeouts });
    await using restarted = await fixture.start();
    const resume = { action: bFresh ? 'retry_fresh' : 'resume', expectedSequence: stopped.sequence };
    const task = await fixture.post('/' + stopped.id + '/execute', resume);
    assert.ok(task.execution);
    assert.ok(stopped.execution);
    assert.deepEqual(task.execution.settings, stopped.execution.settings);
    await fixture.wait(task.id, 'completed');
    const calls = fixture.calls();
    assert.equal(calls.length, 7);
    assert.deepEqual(calls[1].args.slice(2), bFresh ? [] : ['--resume', session]);
    assert.deepEqual(calls[4].args.slice(2), ['--resume', session]);

    for (const index of [2, 3, 5, 6]) {
        assert.equal(calls[index].args.length, 2);
    }
}

function modelOf(call: Call): string {

    return call.model;
}

async function delegateAndIntegrate(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path, false, false, true);
    await using server = await fixture.start();
    fixture.choices[1].bExecutor = true;
    fixture.choices[3].bExecutor = true;
    writeFileSync(fixture.pause, '');
    const pending = await fixture.submit('分工');
    const id = pending.id;
    let task = await fixture.wait(id, 'running', 6);
    const deadline = Date.now() + 10000;
    assert.ok(task.execution);

    while (!(task.execution.contributions ?? []).length) {
        assert.ok(Date.now() < deadline, '没有收到独立执行结果');
        await delay(30);
        task = fixture.store.get(id);
        assert.ok(task.execution);
    }

    assert.deepEqual(task.execution.assignments, [
        { member: 1, task: '处理子任务 1' }, { member: 3, task: '处理子任务 3' }
    ]);
    assert.ok(task.execution.contributions);
    assert.equal(task.execution.contributions[0].member, 3);
    const receipt = { provider: 'mock', model: 'delta', transport: 'cli' };
    assert.deepEqual(task.execution.contributions[0].receipt, receipt);
    assert.equal(memberStates(task)[1].status, 'busy');
    assert.equal(memberStates(task)[3].status, 'idle');
    const interrupted = await fixture.post('/' + id + '/interrupt', { expectedSequence: task.sequence, confirmed: true });
    assert.equal(canRetryFresh(interrupted), false);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    unlinkSync(fixture.pause);
    await fixture.post('/' + id + '/execute', { expectedSequence: interrupted.sequence, action: 'resume' });
    const done = await fixture.wait(id, 'completed');
    assert.ok(done.bindings);
    assert.equal(done.bindings[3].bExecutor, true);
    assert.equal(readFileSync(fixture.file, 'utf8'), '整合1,3');
    const calls = fixture.calls();
    assert.equal(calls.length, 10);
    assert.deepEqual(calls.slice(1, 3).map(modelOf).sort(), ['epsilon', 'gamma']);
    assert.equal(calls[3].duty, 'delegate');
    assert.deepEqual(calls.slice(4, 6).map(modelOf).sort(), ['beta', 'delta']);
    assert.equal(calls[6].model, 'beta');
    assert.equal(calls[6].assignment, '处理子任务 1');
    assert.equal(calls[6].args.length, 2);
    assert.equal(calls[6].contributions, undefined);
    assert.equal(calls[7].duty, 'integrate');
    assert.equal(calls[7].model, 'alpha');
    assert.ok(calls[7].contributions);
    assert.equal(calls[7].contributions.length, 2);
    assert.deepEqual(calls.slice(8).map(modelOf).sort(), ['epsilon', 'gamma']);
    assert.equal(calls[8].contributions, undefined);
    assert.match(JSON.stringify(done.events), /主 Agent 分派任务/);
}

async function retryFailedProposal(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path, false, false, true);
    fixture.choices[1].bExecutor = true;
    fixture.choices[3].bExecutor = true;
    fixture.store.saveSettings({ planReviewLimit: 1, codeReviewLimit: 1, bContinuousCodeReview: true });
    writeFileSync(fixture.pause, '');
    let failed: TaskSnapshot;

    {
        await using server = await fixture.start();
        const pending = await fixture.submit('重试分工提案');
        failed = await fixture.wait(pending.id, 'execution_failed');
        assert.ok(failed.execution);
        assert.match(failed.execution.message, /执行3.*CLI 未返回有效的 JSON 结果。无法确认唯一完整的执行提案，已暂停且未重发。点击「继续执行」/);
        assert.ok(failed.execution.contributions);
        assert.equal(failed.execution.contributions.length, 1);
        assert.equal(failed.execution.contributions[0].member, 1);
        assert.equal(fixture.calls().length, 6);
        assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    }

    unlinkSync(fixture.pause);
    await using restarted = await fixture.start();
    assert.equal(fixture.store.get(failed.id).sequence, failed.sequence);
    const resume = { expectedSequence: failed.sequence, action: 'resume' };
    await fixture.post('/' + failed.id + '/execute', resume);
    const done = await fixture.wait(failed.id, 'completed');
    assert.ok(done.execution);
    assert.equal(done.execution.settings.bContinuousCodeReview, true);
    assert.doesNotMatch(JSON.stringify(done.events), /只供核对的说明/);
    const calls = fixture.calls().slice(6);
    assert.equal(calls.length, 4);
    assert.equal(calls[0].duty, 'execute');
    assert.equal(calls[0].assignment, '处理子任务 3');
    assert.equal(calls[0].round, failed.execution.round);
    assert.equal(calls[1].duty, 'integrate');
    assert.ok(calls[1].contributions);
    assert.deepEqual(calls[1].contributions[0], failed.execution.contributions[0]);
    assert.deepEqual(calls.slice(2).map(identify).sort(), ['epsilon/code_review', 'gamma/code_review']);
    assert.equal(readFileSync(fixture.file, 'utf8'), '整合1,3');
}

async function validateDelegation(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    const first = fixture.choices[0];
    await fixture.post('', { ...draft, choices: [{ ...first, bExecutor: true }] }, 400);
    await fixture.post('', { ...draft, choices: [first, { ...fixture.choices[1], bExecutor: 'false' }] }, 400);
    fixture.choices[1].bExecutor = true;
    fixture.choices[2].bExecutor = true;
    const invalid = await fixture.submit('无效分工');
    const failed = await fixture.wait(invalid.id, 'execution_failed');
    assert.ok(failed.execution);
    assert.match(failed.execution.message, /非执行成员/);
    assert.equal(fixture.calls().length, 3);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');

    const valid = await fixture.submit('主办自审');
    await fixture.wait(valid.id, 'completed');
    const calls = fixture.calls().slice(3);
    assert.equal(identify(calls[1]), 'alpha/plan_review');
    assert.equal(identify(calls[6]), 'alpha/code_review');
    assert.equal(calls[6].args.length, 2);
    assert.equal(readFileSync(fixture.file, 'utf8'), '整合1,2');
}

async function rejectSharedSession(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    fixture.choices[1].bExecutor = true;
    const pending = await fixture.submit('复用执行会话');
    const failed = await fixture.wait(pending.id, 'execution_failed');
    assert.ok(failed.execution);
    assert.equal(failed.execution.stage, 'code_review');
    assert.match(failed.execution.message, /相同会话编号/);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
}

async function sendLead(fixture: Fixture, task: TaskSnapshot, text: string): Promise<TaskSnapshot> {

    const fields = { expectedSequence: task.sequence, action: 'lead', member: 0, confirmed: true, text };
    const sent = await fixture.post('/' + task.id + '/agents', fields);
    assert.ok(sent.chattingAgentIds);
    assert.equal(sent.chattingAgentIds.length, 1);

    return sent;
}

async function awaitReply(fixture: Fixture, sent: TaskSnapshot): Promise<TaskSnapshot> {

    const deadline = Date.now() + 10000;
    let reply = sent;

    while (reply.sequence === sent.sequence) {
        assert.ok(Date.now() < deadline, '未收到主 Agent 回复');
        await delay(30);
        reply = fixture.store.get(sent.id);
    }

    const answer = reply.events[sent.events.length];
    assert.ok(answer.messages);
    assert.equal(answer.messages[0].role, 'agent', JSON.stringify(answer));
    assert.equal(answer.messages[0].stage, '主 Agent 回复');

    return reply;
}

async function leadDuringWork(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const fixture = new Fixture(root.path);
    await using server = await fixture.start();
    writeFileSync(fixture.pause, '');
    const pending = await fixture.submit('消息与写入');
    let task = await fixture.wait(pending.id, 'running', 6);
    const deadline = Date.now() + 10000;
    assert.ok(task.execution);

    while (!task.execution.reviews.length) {
        assert.ok(Date.now() < deadline);
        await delay(30);
        task = fixture.store.get(pending.id);
        assert.ok(task.execution);
    }

    for (const question of ['进度如何？', '换个方式呢']) {
        const answer = await awaitReply(fixture, await sendLead(fixture, task, question));
        assert.deepEqual(answer.execution, task.execution);
        task = answer;
    }

    assert.match(JSON.stringify(task.events), /clarify \/ 换个方式呢/);
    const hold = fixture.pause + '.lead';
    writeFileSync(hold, '');
    const instruction = '改成离线模式';
    const sent = await sendLead(fixture, task, instruction);
    unlinkSync(fixture.pause);
    await delay(300);
    assert.equal(readFileSync(fixture.file, 'utf8'), 'old');
    assert.equal(fixture.store.get(sent.id).status, 'running');
    unlinkSync(hold);
    const done = await fixture.wait(sent.id, 'completed');
    assert.ok(done.execution);
    assert.ok(done.execution.instructions);
    assert.match(done.execution.instructions.at(-2) ?? '', /换个方式呢/);
    assert.equal(done.execution.instructions.at(-1), instruction);
    assert.equal(readFileSync(fixture.file, 'utf8'), instruction);
    const calls = fixture.calls();
    assert.equal(calls[8].model, 'alpha');
    assert.equal(calls[8].canAdjust, true);
    assert.equal(calls[9].stage, 'plan');
    assert.deepEqual(calls[9].instructions, done.execution.instructions);
    assert.equal(calls.length, 15);
    const reply = await awaitReply(fixture, await sendLead(fixture, done, '结果是什么？'));
    assert.equal(reply.status, 'completed');
    assert.deepEqual(reply.execution, done.execution);
    const last = fixture.calls().at(-1);
    assert.ok(last);
    assert.equal(last.canAdjust, false);
    assert.match(JSON.stringify(last.history), /adjust \/ 改成离线模式/);
}

test('主 Agent 在执行时答疑、澄清并在旧版写入前重排，完成后可继续追问', leadDuringWork);
test('拒绝复审成员复用执行成员会话，保留项目原文', rejectSharedSession);
test('多人独立执行，中断后只补跑缺少的成果，主办整合后仅交给复审成员', delegateAndIntegrate);
test('持续复审遇多份提案暂停，重启后只重试失败分工，整合并独立复审通过后才写入', retryFailedProposal);
test('无效角色和派工不可执行，没有独立复审员时主办用新会话自审', validateDelegation);
test('各模型阶段均忽略旧设置中的总时限和空闲时限', stageLimits);
test('首轮中断前持久化分块输出的 Codex 主办编号，重启后保留原设置续接，复审保持独立', resumeStreamingAuthor.bind(null, false));
test('用户明确选择新会话时重试同一主办步骤，后续步骤仍可续接', resumeStreamingAuthor.bind(null, true));
test('多模型按轮复审方案和成果，退回意见交给原会话，通过后才修改项目', reviseBothStages);
test('主办续接已验证版本只收变化，独立复审仍收完整材料', resumeMaterials.bind(null, false));
test('主办不能证明持有旧版时仅新开一次会话，文件交接补齐材料并保存两次用量', resumeMaterials.bind(null, true));
test('方案持续复审后代码按上限暂停，选择继续可带回全部意见且不影响全局设置', continuePastLimit);
test('中断持续复审可恢复限次，只补跑未完成的成员并在分歧时停下', switchPausedReviewMode.bind(null, false));
test('中断限次复审可切换为持续，只补跑未完成的成员并在通过后写入', switchPausedReviewMode.bind(null, true));
test('冻结复审上限，到限等待人工修改或采纳，过期指令不会重复执行', decideAtLimit);
test('中断复审后只重试未完成的成员，文件冲突保留用户内容并重新生成', interruptAndResume);
test('执行前可双向切换成员角色，保留身份和设置，不启动任务并拒绝无效操作', switchReadyRole);
test('成果复审中改为执行后重新派工和整合，剩余成员通过新版前不写入', switchDuringCodeReview);
test('暂停时将唯一执行成员改为复审，清除主办自审回执，手动恢复后由该成员复审', switchAfterSelfReview);
test('复审期间替换阻塞成员为主办同款模型，独立新会话保留其他成员回执并拒绝过期操作', replaceReviewer);
test('运行中定向对话不改变复审状态，指令只重发给指定成员', directReviewer);
test('暂停中移除最后一名待审成员仅等待用户采纳，不自动写入', removeLastPending);
test('暂停时移除已完成成员同时移除当轮回执，手动恢复后只调用剩余成员', removePausedReviewer);
test('删除与改名必须在复审后由用户确认', confirmFileOperations);
test('按授权构建和测试，失败仅重试未通过的脚本并保留改动和脱敏日志', resumeChecks);
test('执行前校验模型选择和项目，拒绝错误模型与错版回执', validateReceipts);
test('位置参数只传材料路径，需求留在临时文件内并在每次调用后清理', fileHandoff);
test('仅验证任务可再启动，单模型独立开审，服务重启后手动恢复且不写项目', resumeAfterRestart);
