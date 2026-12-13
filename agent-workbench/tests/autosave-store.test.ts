import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { WorkbenchStore } from '../server/store.js';
import type { CliBinding, CliChoice } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';

const temporaryPrefix = join(tmpdir(), 'workbench-autosave-');
const draft = { title: '新需求', content: '保留正文\n  第二行', expectedSequence: 0 };
const first = { id: 'one', revision: 1, provider: 'local', model: 'a' };
const second = { id: 'two', revision: 2, provider: 'local', model: 'b' };
const initial = { completed: 0, total: 1, message: '等待验证' };
const conflict = { status: 409 };

function binding(choice: CliChoice): CliBinding {

    const { provider, model } = choice;

    return {
        config: {
            id: choice.id, revision: choice.revision, name: '测试', template: 'custom', executable: 'fixture',
            versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: [{ provider, model }]
        },
        verification: {
            provider, model, bPassed: true, actualModel: model, message: '成功', checkedAt: '2026-12-12', bSession: false
        }
    };
}

function rejectManualChanges(store: WorkbenchStore, task: TaskSnapshot): void {

    const expectedSequence = task.sequence;

    assert.throws(store.update.bind(store, task.id, { ...draft, expectedSequence }), conflict);
    assert.throws(store.addNote.bind(store, task.id, { text: '记录', expectedSequence }), conflict);
    assert.deepEqual(store.get(task.id), task);
}

function persistPartialDraft(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const id = randomUUID();
    const input = { ...draft, title: '' };
    const choice = { ...first, executable: '不应写入选择记录' };
    const saved = store.autosave(id, input, [choice]);
    assert.equal(saved.id, id);
    assert.equal(saved.status, 'draft');
    assert.equal(saved.sequence, 1);
    assert.equal(saved.title, '');
    assert.equal(saved.content, draft.content);
    assert.deepEqual(saved.choices, [first]);
    rejectManualChanges(store, saved);

    const reopened = new WorkbenchStore(root.path);
    assert.deepEqual(reopened.get(id), saved);
    assert.throws(reopened.autosave.bind(reopened, id, input, []), conflict);
    assert.throws(reopened.submit.bind(reopened, id, draft, []), conflict);

    const update = { ...draft, content: '', expectedSequence: 1 };
    const edited = reopened.autosave(id, update, [second]);
    assert.equal(edited.content, '');
    assert.equal(edited.sequence, 2);
    assert.deepEqual(edited.events, saved.events);
    assert.deepEqual(edited.choices, [second]);
    assert.throws(store.autosave.bind(store, id, update, []), conflict);
    assert.throws(store.submit.bind(store, id, { ...draft, expectedSequence: 1 }, []), conflict);
    assert.deepEqual(store.get(id), edited);

    const submitted = store.submit(id, { ...draft, expectedSequence: 2 }, [first, second]);
    assert.equal(submitted.createdAt, saved.createdAt);
    assert.equal(submitted.status, 'preparing');
    assert.equal(submitted.content, draft.content);
    assert.equal(submitted.sequence, 3);
    assert.deepEqual(submitted.choices, [first, second]);
    assert.ok(submitted.preparation);
    assert.equal(submitted.preparation.completed, 0);
    assert.equal(submitted.preparation.total, 2);
    rejectManualChanges(store, submitted);

    const duplicate = { ...draft, expectedSequence: submitted.sequence };
    assert.throws(store.autosave.bind(store, id, duplicate, []), conflict);
    assert.throws(store.submit.bind(store, id, duplicate, []), conflict);
    assert.deepEqual(reopened.get(id), submitted);

    const { content, choices, events, preparation, ...summary } = submitted;
    assert.deepEqual(store.list(), [summary]);
}

function persistProgress(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const task = store.submit('', draft, [first, second]);
    const { id } = task;
    const partial = { completed: 1, total: 2, message: '正在验证' };
    const bindings = [binding(first)];
    const saved = store.progress(id, 1, 'preparing', partial, bindings);
    assert.equal(saved.sequence, 2);
    assert.deepEqual(saved.events.slice(0, -1), task.events);
    assert.equal(saved.events[1].kind, 'progress');
    assert.equal(saved.events[1].sequence, saved.sequence);
    assert.equal(saved.events[1].createdAt, saved.updatedAt);
    assert.equal(saved.events[1].text, partial.message);
    assert.deepEqual(saved.bindings, bindings);
    assert.deepEqual(saved.preparation, partial);
    assert.throws(store.progress.bind(store, id, 1, 'failed', partial, bindings), conflict);
    assert.throws(store.progress.bind(store, id, 2, 'ready', partial, bindings), conflict);
    assert.throws(store.progress.bind(store, id, 2, 'draft', partial, bindings), conflict);
    assert.throws(store.progress.bind(store, id, 2, 'preparing', initial, [], [first]), conflict);

    const reopened = new WorkbenchStore(root.path);
    assert.deepEqual(reopened.get(id), saved);
    const paused = reopened.progress(id, 2, 'interrupted', partial, bindings);
    assert.deepEqual(paused.choices, task.choices);
    assert.deepEqual(paused.bindings, bindings);
    assert.deepEqual(paused.events.slice(0, -1), saved.events);
    assert.deepEqual(paused.events[2].messages, [{ role: 'system', text: partial.message }]);
    assert.throws(store.progress.bind(store, id, 3, 'failed', partial, bindings), conflict);

    const restarted = store.progress(id, 3, 'preparing', { ...initial, total: 2 }, []);
    assert.deepEqual(restarted.choices, task.choices);
    assert.equal('bindings' in restarted, false);
    store.progress(id, 4, 'failed', { ...initial, total: 2, message: '配置已更改' }, []);
    const changed = store.progress(id, 5, 'preparing', initial, [], [second]);
    assert.deepEqual(changed.choices, [second]);

    const complete = { ...initial, completed: 1, message: '验证成功' };
    const ready = store.progress(id, 6, 'ready', complete, [binding(second)]);
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.bindings, [binding(second)]);
    assert.deepEqual(ready.choices, [second]);
    assert.deepEqual(ready.preparation, complete);
    assert.throws(store.progress.bind(store, id, 7, 'preparing', initial, []), conflict);
    assert.deepEqual(reopened.get(id), ready);
}

function protectDirectories(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const task = store.submit('', draft, []);
    const directory = join(root.path, 'Conversations');
    const linked = randomUUID();
    symlinkSync(join(directory, task.id), join(directory, linked), 'junction');

    for (const id of ['../Core', '..\\Core', task.id + '/.', directory]) {
        assert.throws(store.autosave.bind(store, id, draft, []), { status: 400 });
        assert.throws(store.submit.bind(store, id, draft, []), { status: 400 });
    }

    assert.throws(store.autosave.bind(store, linked, draft, []), conflict);
    assert.throws(store.submit.bind(store, linked, { ...draft, expectedSequence: 1 }, []), { status: 404 });
    assert.deepEqual(store.get(task.id), task);
    assert.equal(task.status, 'ready');

    const { content, events, ...summary } = task;
    assert.deepEqual(store.list(), [summary]);
}

function rollbackProgress(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const task = store.submit('', draft, [first]);
    const database = new DatabaseSync(join(root.path, 'Conversations', task.id, 'task.sqlite'));

    try {
        database.exec(`
            CREATE TRIGGER fail_event BEFORE INSERT ON events
            BEGIN SELECT RAISE(ABORT, 'event failed'); END;
        `);
    } finally {
        database.close();
    }

    const complete = { completed: 1, total: 1, message: '验证成功' };
    const save = store.progress.bind(store, task.id, 1, 'ready', complete, [binding(first)]);
    assert.throws(save, /event failed/);
    assert.deepEqual(store.get(task.id), task);
}

function preserveLegacyTask(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const task = store.create(draft, [binding(first)]);
    const database = new DatabaseSync(join(root.path, 'Conversations', task.id, 'task.sqlite'));

    try {
        database.exec(`
            ALTER TABLE task DROP COLUMN status;
            ALTER TABLE task DROP COLUMN choices;
            ALTER TABLE task DROP COLUMN preparation;
        `);
    } finally {
        database.close();
    }

    const { status, ...legacy } = task;
    assert.deepEqual(store.get(task.id), legacy);
    assert.equal(store.list()[0].status, undefined);
    const update = { ...draft, content: '兼容旧任务', expectedSequence: 1 };
    assert.throws(store.submit.bind(store, task.id, update, []), conflict);
    assert.deepEqual(store.update(task.id, update).bindings, legacy.bindings);
}

test('自动保存保留未写完的草稿，按版本提交为同一任务，冲突不覆盖', persistPartialDraft);
test('后台进度持久化，支持中断、失败后重试及重选，拒绝非法转换', persistProgress);
test('首次保存拒绝非法路径和链接，无模型提交不增加额外快照字段', protectDirectories);
test('验证结果写入失败时同步回滚状态、进度、绑定和版本', rollbackProgress);
test('旧数据库可继续修改并保留绑定，不能被当作新草稿提交', preserveLegacyTask);
