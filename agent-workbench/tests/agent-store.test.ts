import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { WorkbenchStore } from '../server/store.js';
import type { CliBinding } from '../shared/cli.js';
import type { Execution } from '../shared/contracts.js';

const prefix = join(tmpdir(), 'workbench-team-');
const draft = { title: '原任务', content: '原需求' };
const choice = { id: 'local', revision: 2, provider: 'mock', model: 'alpha' };
const binding: CliBinding = {
    config: {
        id: choice.id, revision: 2, name: '同名', template: 'custom', executable: 'mock',
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: [choice]
    },
    verification: {
        provider: choice.provider, model: choice.model, bPassed: true, actualModel: choice.model,
        message: '通过', checkedAt: '2026-12-13', bSession: true
    }
};
const bindings = [
    { ...binding, agentId: 'second', bFast: false, effort: 'medium' },
    { ...binding, agentId: 'first', bFast: true, effort: 'high' }
];
const execution: Execution = {
    stage: 'plan_review', round: 1, message: '审查计划', directory: 'project',
    settings: { planReviewLimit: 2, codeReviewLimit: 3 }, plan: '原计划', result: '',
    changes: [], reviews: [{ reviewer: '同名', verdict: 'pass', reason: '可行' }], feedback: '', authorSession: 's'
};
const messages = [{ role: 'user', text: '@同名 进度如何？' }, { role: 'agent', agentId: 'first', text: '审查中' }];
const update = { status: 'running', execution, bindings };

function interleaveChat(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    let task = store.create(draft, bindings);
    const { id } = task;

    for (const status of ['ready', 'running', 'execution_failed', 'running', 'execution_interrupted',
        'running', 'awaiting_review', 'completed']) {
        if (status !== 'ready') {
            task = store.execution(id, task.sequence, status, execution, []);
        }

        const saved = store.agentEvent(id, task.sequence, messages);
        assert.equal(saved.sequence, task.sequence + 1);
        assert.equal(saved.status, status);
        assert.deepEqual(saved.execution, task.execution);
        assert.deepEqual(saved.bindings, bindings);
        assert.deepEqual(saved.events.slice(0, -1), task.events);
        const last = saved.events.at(-1);
        assert.ok(last);
        assert.equal(last.kind, 'agent_chat');
        assert.deepEqual(last.messages, messages);
        assert.throws(store.agentEvent.bind(store, id, task.sequence, messages), { status: 409 });
        assert.deepEqual(store.get(id), saved);
        task = saved;
    }

    assert.throws(store.agentEvent.bind(store, id, task.sequence, messages, update), { status: 409 });
}

function persistTeam(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const pending = store.submit('', { ...draft, expectedSequence: 0 }, [choice]);
    const { id } = pending;
    assert.throws(store.agentEvent.bind(store, id, pending.sequence, messages), { status: 409 });

    const preparation = { completed: 1, total: 1, message: '验证完成' };
    const ready = store.progress(id, pending.sequence, 'ready', preparation, [binding]);
    const running = store.execution(id, ready.sequence, 'running', execution, []);
    const saved = store.agentEvent(id, running.sequence, messages, update);

    assert.equal(saved.sequence, running.sequence + 1);
    assert.equal(saved.title, draft.title);
    assert.equal(saved.content, draft.content);
    assert.equal(saved.createdAt, ready.createdAt);
    assert.deepEqual(saved.execution, execution);
    assert.deepEqual(saved.bindings, bindings);
    assert.deepEqual(saved.choices, [
        { ...choice, bFast: false, effort: 'medium' }, { ...choice, bFast: true, effort: 'high' }
    ]);
    assert.deepEqual(saved.preparation, { ...preparation, completed: 2, total: 2 });
    assert.deepEqual(saved.events.slice(0, -1), running.events);
    const last = saved.events.at(-1);
    assert.ok(last);
    assert.equal(last.kind, 'team');
    assert.deepEqual(last.messages, messages);
    assert.deepEqual(new WorkbenchStore(root.path).get(id), saved);
}

function changePausedTeam(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const ready = store.create(draft, [binding]);
    const { id } = ready;
    const running = store.execution(id, ready.sequence, 'running', execution, []);
    const paused = store.execution(id, running.sequence, 'execution_failed', execution, []);
    assert.throws(store.agentEvent.bind(store, id, paused.sequence, messages, update), { status: 409 });
    assert.deepEqual(store.get(id), paused);

    const next = { ...execution, stage: 'code', message: '等待继续' };
    const change = { status: 'execution_interrupted', execution: next, bindings };
    const saved = store.agentEvent(id, paused.sequence, messages, change);
    assert.equal(saved.preparation, undefined);
    assert.equal(saved.status, change.status);
    assert.deepEqual(saved.execution, next);
    assert.deepEqual(saved.bindings, bindings);
    assert.deepEqual(store.get(id), saved);
}

function rollbackTeam(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const ready = store.create(draft, [binding]);
    const { id } = ready;
    const build = store.execution(id, ready.sequence, 'running', { ...execution, stage: 'build' }, []);
    assert.throws(store.agentEvent.bind(store, id, build.sequence, messages, update), { status: 409 });

    const running = store.execution(id, build.sequence, 'running', execution, []);
    assert.throws(store.agentEvent.bind(store, id, build.sequence, messages, update), { status: 409 });
    const save = store.agentEvent.bind(store, id, running.sequence, messages);
    const failed = { ...binding, verification: { ...binding.verification, bPassed: false } };

    for (const invalid of [[], [binding, failed]]) {
        assert.throws(save.bind(null, { ...update, bindings: invalid }), { status: 409 });
        assert.deepEqual(store.get(id), running);
    }

    const database = new DatabaseSync(join(root.path, 'Conversations', id, 'task.sqlite'));

    try {
        database.exec("CREATE TRIGGER rejectTeam BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'reject'); END");
    } finally {
        database.close();
    }

    assert.throws(save.bind(null, { ...update, status: 'completed' }), /reject/);
    assert.deepEqual(store.get(id), running);
}

test('成员聊天与任务执行交错写入，保留状态和历史并检查版本', interleaveChat);
test('同名同模型成员按席位保存独立身份和选项，验证计数同步变化', persistTeam);
test('旧任务没有验证进度，暂停后调整成员不能自动重启', changePausedTeam);
test('拒绝错误阶段、过期版本、空团队和未验证成员，事件插入失败时回滚所有变更', rollbackTeam);
