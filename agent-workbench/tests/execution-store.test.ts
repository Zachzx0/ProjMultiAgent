import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { WorkbenchStore } from '../server/store.js';
import type { CliBinding } from '../shared/cli.js';
import type { Execution } from '../shared/contracts.js';

const prefix = join(tmpdir(), 'workbench-execution-');
const draft = { title: '任务', content: '原始正文' };
const choice = { id: 'one', revision: 1, provider: 'local', model: 'alpha' };
const binding: CliBinding = {
    config: {
        id: choice.id, revision: 1, name: '测试入口', template: 'custom', executable: 'mock',
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: [choice]
    },
    verification: {
        provider: choice.provider, model: choice.model, bPassed: true, actualModel: choice.model,
        message: '通过', checkedAt: '2026-12-13', bSession: true
    }
};
const execution: Execution = {
    stage: 'plan', round: 1, message: '设计计划', directory: 'project',
    settings: { planReviewLimit: 2, codeReviewLimit: 3 }, plan: '计划', result: '',
    changes: [], reviews: [], feedback: '', authorSession: 'session'
};
const messages = [{ role: 'agent', text: '计划详情', stage: 'plan', round: 1, sessionId: 'session' }];

function rejectInvalidWrites(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const unbound = store.create(draft);
    const failed = { ...binding, verification: { ...binding.verification, bPassed: false } };
    const mixed = store.create(draft, [binding, failed]);
    const preparing = store.submit('', { ...draft, expectedSequence: 0 }, [choice]);

    for (const task of [unbound, mixed, preparing]) {
        const start = store.execution.bind(store, task.id, task.sequence, 'running', execution, []);
        assert.throws(start, { status: 409 });
        assert.deepEqual(store.get(task.id), task);
    }

    const { id, sequence } = store.create(draft, [binding]);
    assert.throws(store.execution.bind(store, id, sequence, 'completed', execution, []), { status: 409 });

    const running = store.execution(id, sequence, 'running', execution, messages);
    const expectedSequence = running.sequence;
    assert.throws(store.execution.bind(store, id, sequence, 'execution_failed', execution, []), { status: 409 });
    assert.throws(store.execution.bind(store, id, expectedSequence, 'ready', execution, []), { status: 409 });
    assert.throws(store.update.bind(store, id, { ...draft, expectedSequence }), { status: 409 });
    assert.throws(store.addNote.bind(store, id, { text: '备注', expectedSequence }), { status: 409 });
    assert.deepEqual(store.get(id), running);
}

function preserveExecutionHistory(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const submitted = store.submit('', { ...draft, expectedSequence: 0 }, [choice]);
    const { id } = submitted;
    const preparation = { completed: 1, total: 1, message: '已验证' };
    const ready = store.progress(id, submitted.sequence, 'ready', preparation, [binding]);
    const path = join(root.path, 'Conversations', id, 'task.sqlite');
    const database = new DatabaseSync(path);

    try {
        database.exec('ALTER TABLE task DROP COLUMN execution');
    } finally {
        database.close();
    }

    const bytes = readFileSync(path);
    assert.deepEqual(store.get(id), ready);
    assert.equal(store.list()[0].status, 'ready');
    assert.deepEqual(readFileSync(path), bytes);

    let previous = ready;
    const stages = [
        'running', 'running', 'execution_failed', 'running', 'execution_interrupted', 'running',
        'awaiting_review', 'running', 'completed', 'running', 'awaiting_review', 'completed'
    ];

    for (const status of stages) {
        const next = { ...execution, message: status };
        const saved = store.execution(id, previous.sequence, status, next, messages);
        assert.equal(saved.status, status);
        assert.equal(saved.sequence, previous.sequence + 1);
        assert.deepEqual(saved.execution, next);
        assert.deepEqual(saved.events.slice(0, -1), previous.events);
        assert.deepEqual(saved.events.at(-1), {
            sequence: saved.sequence, kind: 'execution', text: next.message, createdAt: saved.updatedAt, messages
        });
        assert.equal(store.list()[0].preview, messages[0].text);
        assert.deepEqual(new WorkbenchStore(root.path).get(id), saved);
        previous = saved;
    }

    const noted = store.addNote(id, { expectedSequence: previous.sequence, text: '补充' });
    assert.deepEqual(noted.execution, previous.execution);

    const edited = store.update(id, { ...draft, content: '修改正文', expectedSequence: noted.sequence });
    assert.equal(edited.status, 'ready');
    assert.equal(edited.execution, undefined);
    assert.deepEqual(edited.events.slice(0, -1), noted.events);
    assert.deepEqual(edited.bindings, ready.bindings);
    assert.deepEqual(edited.preparation, ready.preparation);
    assert.deepEqual(store.get(id), edited);
}

function invalidateRenamedTask(): void {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const { id, sequence } = store.create(draft, [binding]);
    const running = store.execution(id, sequence, 'running', execution, messages);
    const review = store.execution(id, running.sequence, 'awaiting_review', execution, []);

    const unchanged = store.update(id, { ...draft, expectedSequence: review.sequence });
    assert.equal(unchanged.status, 'awaiting_review');
    assert.deepEqual(unchanged.execution, execution);

    const renamed = store.update(id, { ...draft, title: '新标题', expectedSequence: unchanged.sequence });
    assert.equal(renamed.title, '新标题');
    assert.equal(renamed.content, draft.content);
    assert.equal(renamed.status, 'ready');
    assert.equal(renamed.execution, undefined);
    assert.deepEqual(renamed.events.slice(0, -1), unchanged.events);
    assert.deepEqual(renamed.bindings, unchanged.bindings);
    assert.deepEqual(store.get(id), renamed);
}

test('原样保存保留待审快照，仅改标题时清除快照并保留绑定和历史', invalidateRenamedTask);
test('执行需要验证通过的绑定，拒绝非法转换、过期写入和运行中的编辑与备注', rejectInvalidWrites);
test('旧库只读打开，执行、恢复、审查和正文更新保留历史及验证信息', preserveExecutionHistory);
