import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { askAgent, clarificationContext, requestDialogue } from '../server/dialogue.js';
import { nameOf } from '../server/team.js';
import { initialExecution } from '../server/workflow.js';
import type { CliBinding } from '../shared/cli.js';
import type { ChatMessage, TaskSnapshot } from '../shared/contracts.js';

const prefix = join(tmpdir(), 'workbench dialogue ');
const script = String.raw`
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8').trim();
let body = input.split('\n').at(-1);

if (!input) {
    const path = args.at(-1).split('\n请读取此次材料文件 ').at(-1);
    body = readFileSync(path, 'utf8');
}

const packet = JSON.parse(body);
const { question } = packet;
const model = question === 'wrong' ? 'other' : args[1];
let sessionId = 'fresh';

if (question === 'reuse') {
    sessionId = 'author';
} else if (question === 'prior') {
    sessionId = 'previous';
}

writeFileSync(join(__dirname, 'call.json'), JSON.stringify({ args, packet, cwd: process.cwd() }));
let text = input ? '{"verdict":"accept"}' : '{"answer":"请核对候选。"}';

if (packet.canAdjust !== undefined) {
    if (question === '改为中文') {
        text = '{"action":"adjust","answer":"我会按原话调整。"}';
    } else if (question === '是，按刚才的要求改') {
        if (packet.clarificationContext.includes('改成蓝色可以吗')) {
            text = '{"action":"adjust","answer":"收到确认。"}';
        } else {
            text = '{"action":"clarify","answer":"请确认颜色。"}';
        }
    } else if (question === '附加字段') {
        text = '{"action":"adjust","answer":"收到","instruction":"模型自拟指令"}';
    } else if (question === '能改吗') {
        text = '{"action":"clarify","answer":"希望修改哪部分？"}';
    } else if (question === '普通回复') {
        text = '尚在复审';
    } else {
        text = '{"action":"answer","answer":"已提交。"}';
    }
}

console.log(JSON.stringify({ model, sessionId, text }));
`;

function fixture(root: string, bArgument = false): CliBinding {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), script);
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\mock.cjs" %*');

    const prompt = bArgument ? ['{prompt}'] : [];
    const model = { provider: 'mock', model: 'alpha', agentName: '顾问' };

    return {
        agentId: 'selected',
        config: {
            id: '', revision: 0, name: '模拟对话', template: 'custom', format: 'json', executable,
            versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}', ...prompt],
            resumeArgs: ['--model', '{model}', '--resume', '{session}', ...prompt], models: [model]
        },
        verification: { ...model, actualModel: 'alpha', bPassed: true, bSession: true, message: '', checkedAt: '' }
    };
}

function snapshot(root: string): TaskSnapshot {

    const execution = initialExecution(root, { planReviewLimit: 2, codeReviewLimit: 2 });
    execution.authorSession = 'author';
    execution.plan = '候选'.repeat(10000);
    execution.memberInstructions = { selected: ['检查范围'], other: ['保密指令'] };

    return {
        id: 'task', sequence: 2, title: '任务', content: '检查方案', createdAt: '', updatedAt: '', execution,
        events: [
            {
                sequence: 1, kind: 'execution', createdAt: '', text: '',
                messages: [{ role: 'agent', agentId: 'selected', text: '初稿' }]
            },
            {
                sequence: 2, kind: 'agent_chat', createdAt: '', text: '',
                messages: [
                    { role: 'user', agentId: 'selected', text: '上次问题' },
                    { role: 'agent', agentId: 'selected', text: '上次回复', sessionId: 'previous' },
                    { role: 'user', agentId: 'other', text: '保密问题' },
                    { role: 'agent', agentId: 'other', name: '顾问', text: '保密回复' }
                ]
            }
        ]
    };
}

async function testIsolation(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path);
    const task = snapshot(root.path);
    const original = structuredClone(task);
    const message = await askAgent(task, binding, 0, '决定？', 'request', root.path, new AbortController().signal);

    assert.deepEqual(task, original);
    assert.deepEqual(message, {
        role: 'agent', agentId: 'selected', requestId: 'request', name: '顾问', stage: '定向对话',
        model: 'mock / alpha', sessionId: 'fresh', text: '{"verdict":"accept"}'
    });

    const record = readFileSync(join(root.path, 'node_modules', 'fixture', 'call.json'), 'utf8');
    assert.doesNotMatch(record, /保密|previous|author/);
    const { args, packet, cwd } = JSON.parse(record);
    assert.deepEqual(args, ['--model', 'alpha']);
    assert.equal(existsSync(cwd), false);
    assert.equal(packet.requirement, '检查方案');
    assert.equal(packet.project, root.path);
    assert.ok(packet.plan.length < 6100);
    assert.deepEqual(packet.memberInstructions, ['检查范围']);
    assert.equal(packet.work[0].text, '初稿');
    assert.deepEqual(packet.history, [{ role: 'user', text: '上次问题' }, { role: 'agent', text: '上次回复' }]);
}

async function testArgument(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path, true);
    const task = snapshot(root.path);
    delete task.execution;
    const message = await askAgent(task, binding, 0, '敏感问题', 'request', root.path, new AbortController().signal);

    assert.equal(message.text, '请核对候选。');
    const record = readFileSync(join(root.path, 'node_modules', 'fixture', 'call.json'), 'utf8');
    const { args, packet, cwd } = JSON.parse(record);
    assert.doesNotMatch(JSON.stringify(args), /敏感问题|检查方案|上次回复/);
    assert.equal(packet.question, '敏感问题');
    assert.equal(existsSync(cwd), false);
}

async function testRejection(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path);
    const task = snapshot(root.path);
    const request = askAgent.bind(null, task, binding, 0);
    const signal = new AbortController().signal;

    await assert.rejects(request('wrong', '1', root.path, signal), /实际模型/);
    await assert.rejects(request('reuse', '2', root.path, signal), /主办会话/);
    await assert.rejects(request('prior', '3', root.path, signal), /独立的新会话/);
    await assert.rejects(request('cancel', '4', root.path, AbortSignal.abort()), { name: 'AbortError' });
}

async function testLeadContext(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path, true);
    const task = snapshot(root.path);
    const state = task.execution;
    assert.ok(state);
    task.status = 'completed';
    task.bindings = [binding, { ...binding, agentId: 'worker', bExecutor: true }, { ...binding, agentId: 'other' }];
    state.stage = 'done';
    state.message = '已完成';
    state.result = '最终成果';
    state.assignments = [{ member: 1, task: '编写文档' }];
    state.contributions = [{
        member: 1, result: '草稿已提交',
        changes: [{ path: 'report.md', digest: '', before: '保密原文', after: '保密全文' }]
    }];
    state.reviews = [{ member: 2, reviewer: '顾问', verdict: 'accept', reason: '内容准确' }];
    task.events.push(
        { sequence: 3, kind: 'note', createdAt: '', text: '保密备注', messages: [
            { role: 'agent', agentId: 'selected', text: '保密内容' }
        ] },
        { sequence: 4, kind: 'execution', createdAt: '', text: '', messages: [
            { role: 'agent', agentId: 'other', text: '核对通过' },
            { role: 'agent', agentId: 'selected', requestId: 'prior', text: '按反馈调整' }
        ] }
    );
    const original = structuredClone(task);
    const signal = new AbortController().signal;
    const result = await requestDialogue(task, binding, 0, '交付内容？', 'lead', signal, true, false);

    assert.deepEqual(task, original);
    assert.equal(result.bAdjust, false);
    assert.equal(result.message.text, '已提交。');
    assert.equal(result.message.stage, '主 Agent 回复');
    assert.equal(result.message.agentId, 'selected');
    const record = readFileSync(join(root.path, 'node_modules', 'fixture', 'call.json'), 'utf8');
    assert.doesNotMatch(record, /保密|previous|author/);
    const { args, packet, cwd } = JSON.parse(record);
    assert.doesNotMatch(JSON.stringify(args), /交付内容|最终成果|上次回复|--resume/);
    assert.equal(existsSync(cwd), false);
    assert.equal(packet.canAdjust, false);
    assert.equal(packet.status, 'completed');
    assert.equal(packet.progress, '已完成');
    assert.equal(packet.result, '最终成果');
    assert.equal(packet.team[1].role, '执行1');
    assert.equal(packet.team[2].role, '复审2');
    assert.deepEqual(packet.assignments, state.assignments);
    assert.deepEqual(packet.reviews, state.reviews);
    assert.equal(packet.contributions[0].result, '草稿已提交');
    assert.equal(packet.contributions[0].files[0].path, 'report.md');
    assert.equal(packet.work.at(-1).text, '核对通过');
    assert.equal(packet.history.at(-1).text, '按反馈调整');
}

async function testLeadDecision(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path);
    const task = snapshot(root.path);
    task.status = 'running';
    task.bindings = [binding];
    const request = requestDialogue.bind(null, task, binding, 0);
    const signal = new AbortController().signal;
    const adjustment = await request('改为中文', '1', signal, true, true);
    assert.equal(adjustment.bAdjust, true);
    assert.equal(adjustment.message.text, '我会按原话调整。');
    const question = await request('能改吗', '2', signal, true, true);
    assert.equal(question.bAdjust, false);
    assert.equal(question.message.bClarification, true);
    assert.equal(question.message.text, '希望修改哪部分？');
    const plain = await request('普通回复', '3', signal, true, true);
    assert.equal(plain.bAdjust, false);
    assert.equal(plain.message.text, '尚在复审');

    await assert.rejects(request('附加字段', '4', signal, true, true), /额外字段/);
    await assert.rejects(request('改为中文', '5', signal, true, false), /仅答疑/);
    await assert.rejects(request('wrong', '6', signal, true, true), /实际模型/);
    await assert.rejects(request('reuse', '7', signal, true, true), /主办会话/);
    await assert.rejects(request('prior', '8', signal, true, true), /独立的新会话/);
}

function appendEvent(task: TaskSnapshot, kind: string, ...messages: ChatMessage[]): void {

    task.sequence += 1;
    task.events.push({ sequence: task.sequence, kind, messages, text: '', createdAt: '' });
}

async function testClarifications(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const binding = fixture(root.path);
    const task = snapshot(root.path);
    task.status = 'running';
    task.bindings = [binding];
    const prefixText = '@' + nameOf(binding, 0) + '\n';
    const question = { role: 'user', agentId: 'selected', requestId: 'blue', text: prefixText + '改成蓝色可以吗' };
    const reply = {
        role: 'agent', agentId: 'selected', requestId: 'blue', bClarification: true, text: '模型提出改为红色'
    };
    appendEvent(task, 'agent_chat', question);
    appendEvent(task, 'agent_chat', reply);
    appendEvent(task, 'execution', { role: 'agent', text: '复审通过' }, { role: 'dispatch', text: '下一步' });
    appendEvent(task, 'agent_chat', { ...question, requestId: 'where', text: prefixText + '只改标题' });
    appendEvent(task, 'agent_chat', { ...reply, requestId: 'where' });
    appendEvent(task, 'agent_chat', { ...question, agentId: 'other', text: '保密私聊' });
    const signal = new AbortController().signal;
    const request = requestDialogue.bind(null, task, binding, 0);
    const result = await request('是，按刚才的要求改', 'confirm', signal, true, true);

    assert.equal(result.bAdjust, true);
    assert.match(result.context, /以最新原话为准.*\n改成蓝色可以吗\n只改标题$/);
    assert.doesNotMatch(result.context, /保密|上次问题|模型提出|复审通过|主Agent/);
    const replacement = await request('改为中文', 'new', signal, true, true);
    assert.equal(replacement.bAdjust, true);
    assert.equal(replacement.context, result.context);

    for (const kind of ['edited', 'team', 'note']) {
        const changed = structuredClone(task);
        appendEvent(changed, kind, { role: 'user', text: '本地备注或任务变更' });
        assert.equal(clarificationContext(changed, binding), '');
    }

    for (const message of [reply, question, { role: 'dispatch', text: '重新启动' }]) {
        const changed = structuredClone(task);
        appendEvent(changed, 'execution', message);
        assert.equal(clarificationContext(changed, binding), '');
    }

    const direct = structuredClone(task);
    appendEvent(direct, 'agent_chat', { ...reply, bClarification: false });
    assert.equal(clarificationContext(direct, binding), '');
    appendEvent(task, 'agent_chat', { ...reply, requestId: 'unmatched' });
    assert.equal(clarificationContext(task, binding), '');
}

void test('定向对话仅提供本成员历史，流程指令作为文本保留', testIsolation);
void test('位置参数仅传材料文件路径，对话结束后清理目录', testArgument);
void test('拒绝模型不符、复用会话和已取消的对话', testRejection);
void test('主 Agent 可查看分工、执行与复审结果，隔离备注和其他成员私聊', testLeadContext);
void test('主 Agent 只有在可调整时明确返回有效调整决定才允许重排', testLeadDecision);
void test('确认修改仅带上同版连续澄清中的用户原话，隔离私聊及已失效的提问', testClarifications);
