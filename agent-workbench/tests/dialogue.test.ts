import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { askAgent } from '../server/dialogue.js';
import { initialExecution } from '../server/workflow.js';
import type { CliBinding } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';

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
const text = input ? '{"verdict":"accept"}' : '{"answer":"请核对候选。"}';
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

void test('定向对话仅提供本成员历史，流程指令作为文本保留', testIsolation);
void test('位置参数仅传材料文件路径，对话结束后清理目录', testArgument);
void test('拒绝模型不符、复用会话和已取消的对话', testRejection);
