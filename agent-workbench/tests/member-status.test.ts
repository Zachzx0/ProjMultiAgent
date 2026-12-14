import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialExecution } from '../server/workflow.js';
import type { CliBinding } from '../shared/cli.js';
import type { ChatMessage, LiveOutput, TaskSnapshot } from '../shared/contracts.js';
import { memberStates, type MemberState } from '../shared/member-status.js';
import { formatMessageTime, liveStart } from '../shared/message-time.js';

const choice = { id: 'tool', revision: 1, provider: 'local', model: 'shared', agentName: '同名成员' };
const binding: CliBinding = {
    config: {
        id: 'tool', revision: 1, name: 'CLI', template: 'custom', executable: 'mock', models: [choice],
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json'
    },
    verification: {
        provider: 'local', model: 'shared', bPassed: true, actualModel: 'shared',
        message: '', checkedAt: '', bSession: true
    }
};

function member(agentId: string): CliBinding {

    return { ...binding, agentId };
}

function snapshot(): TaskSnapshot {

    return {
        id: 'task', title: '标题', content: '正文', sequence: 7, events: [], createdAt: '', updatedAt: '',
        status: 'running', bindings: ['lead', 'a', 'b', 'c', 'd', 'e'].map(member)
    };
}

function statusOf(state: MemberState): string {

    return state.status;
}

function statuses(task: TaskSnapshot, live?: LiveOutput): string[] {

    return memberStates(task, live).map(statusOf);
}

function showLocalTime(): void {

    const today = new Date(2026, 11, 14, 0, 1, 2);
    const yesterday = new Date(2026, 11, 13, 23, 59, 59);
    assert.equal(formatMessageTime(today.toISOString(), today), '00:01:02');
    assert.equal(formatMessageTime(yesterday.toISOString(), today), '2026-12-13 23:59:59');
    assert.equal(formatMessageTime('invalid', today), '');
    const script = { name: '检查', text: '第一行', startedAt: yesterday.getTime() };
    assert.equal(liveStart(script), yesterday.toISOString());
    assert.equal(liveStart({ ...script, text: '第二行' }), yesterday.toISOString());
    assert.equal(liveStart({ ...script, startedAt: Number.NaN }), '');
}

function verifyInOrder(): void {

    const task = snapshot();
    task.status = 'preparing';
    task.choices = [choice, { ...choice, model: 'next', agentName: '' }, { ...choice, model: 'last' }];
    task.preparation = { completed: 1, total: 3, message: '' };
    task.bindings = [{ ...binding, verification: { ...binding.verification, bPassed: false } }];
    assert.deepEqual(statuses(task), ['error', 'busy', 'idle']);
    assert.equal(memberStates(task)[1].name, 'next');
    task.status = 'interrupted';
    assert.deepEqual(statuses(task), ['error', 'idle', 'idle']);
    task.preparation.completed = 0;
    task.status = 'preparing';
    assert.deepEqual(statuses(task), ['busy', 'idle', 'idle']);
    assert.equal(memberStates(task)[0].binding, undefined);
}

function concurrentReviews(): void {

    const task = snapshot();
    const execution = initialExecution('', { planReviewLimit: 2, codeReviewLimit: 3 });
    task.execution = execution;
    assert.deepEqual(statuses(task), ['busy', 'idle', 'idle', 'idle', 'idle', 'idle']);
    execution.stage = 'plan_review';
    assert.deepEqual(statuses(task), ['idle', 'busy', 'busy', 'busy', 'busy', 'idle']);
    execution.reviews = [{ member: 2, reviewer: '同名成员', verdict: 'accept', reason: '通过' }];
    assert.deepEqual(statuses(task), ['idle', 'busy', 'idle', 'busy', 'busy', 'busy']);
    const live = { sequence: 7, entries: [], busyAgentIds: ['c', 'd'], failedAgentIds: ['a'] };
    assert.deepEqual(statuses(task, live), ['idle', 'error', 'idle', 'busy', 'busy', 'idle']);
    task.sequence++;
    assert.deepEqual(statuses(task, live), statuses(task));
    task.status = 'execution_failed';
    execution.failedAgentIds = ['a'];
    assert.deepEqual(statuses(task), ['idle', 'error', 'idle', 'idle', 'idle', 'idle']);
    task.status = 'running';
    task.bindings = [member('lead')];
    execution.reviews = [];
    assert.deepEqual(statuses(task), ['busy']);
    execution.stage = 'build';
    assert.deepEqual(statuses(task), ['idle']);
}

function directMessage(): void {

    const task = snapshot();
    task.status = 'completed';
    task.bindings = [member('lead'), member('a')];
    const request = { requestId: 'question', agentId: 'a', text: '内容' };
    const messages: ChatMessage[] = [{ ...request, role: 'dispatch' }];
    task.events = [{ kind: 'agent_chat', sequence: 1, text: '', createdAt: '', messages }];
    task.chattingAgentIds = ['a'];
    assert.deepEqual(statuses(task), ['idle', 'busy']);
    delete task.chattingAgentIds;
    assert.deepEqual(statuses(task), ['idle', 'idle']);
    messages.push({ ...request, role: 'system', bCancelled: true });
    assert.deepEqual(statuses(task), ['idle', 'idle']);
    messages.push({ ...request, requestId: 'failed', role: 'system' });
    assert.deepEqual(statuses(task), ['idle', 'error']);
    messages.push({ ...request, requestId: 'retry', role: 'agent' });
    assert.deepEqual(statuses(task), ['idle', 'idle']);
}

test('消息时间使用本地时区，跨日保留日期，缺少记录时不编造时间', showLocalTime);
test('按顺序显示验证进度，区分失败、正在验证和等待的成员', verifyInOrder);
test('同名成员并行复审、排队、乱序完成、失败与单人自审按稳定身份显示', concurrentReviews);
test('任务外的定向对话区分运行、断线恢复、取消、失败和重试', directMessage);
