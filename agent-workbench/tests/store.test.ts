import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Problem } from '../server/problem.js';
import { WorkbenchStore } from '../server/store.js';
import type { TaskEvent } from '../shared/contracts.js';
import { defaultTimeouts } from '../shared/timeouts.js';

const temporaryPrefix = join(tmpdir(), 'workbench-store-');
const draft = { title: '任务一', content: "原文 '草稿'\n第二行" };

function checkProblem(status: number, error: unknown): boolean {

    assert.ok(error instanceof Problem);
    assert.equal(error.status, status);

    return true;
}

function describeEvent(event: TaskEvent): string {

    return event.sequence + '/' + event.kind;
}

function persistIndependentTasks(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const root = join(temporary.path, 'Saved');
    const store = new WorkbenchStore(root);
    assert.deepEqual(store.list(), []);

    const first = store.create(draft);
    const second = store.create({ title: '任务二', content: '独立内容' });
    assert.notEqual(first.id, second.id);
    assert.equal(first.createdAt, first.updatedAt);
    assert.equal(first.content, draft.content);

    const edited = store.update(first.id, { title: '改名', content: '修订内容', expectedSequence: 1 });
    const note = "  保留空格\n'引号'  ";
    const latest = store.addNote(first.id, { text: note, expectedSequence: edited.sequence });
    assert.equal(latest.title, '改名');
    assert.equal(latest.content, '修订内容');
    assert.equal(latest.sequence, 3);
    assert.equal(latest.createdAt, first.createdAt);
    assert.deepEqual(latest.events.map(describeEvent), ['1/created', '2/edited', '3/note']);
    assert.equal(latest.events[2].text, note);
    assert.equal(latest.events[2].createdAt, latest.updatedAt);

    const reopened = new WorkbenchStore(root);
    assert.deepEqual(reopened.get(first.id), latest);
    assert.deepEqual(reopened.get(second.id), second);

    const summaries = reopened.list();
    assert.equal(summaries.length, 2);
    assert.equal(summaries[0].id, first.id);
    assert.equal(summaries[0].sequence, latest.sequence);
    assert.equal('content' in summaries[0], false);
    assert.equal('events' in summaries[0], false);
    assert.deepEqual(readdirSync(join(root, 'Conversations', second.id)), ['task.sqlite']);
}

function rejectStaleChanges(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const writer = new WorkbenchStore(temporary.path);
    const reader = new WorkbenchStore(temporary.path);
    const original = writer.create(draft);
    const saved = writer.addNote(original.id, { text: '新的记录', expectedSequence: 1 });

    const edit = reader.update.bind(reader, original.id, { title: '旧版本', content: '丢失', expectedSequence: 1 });
    const note = reader.addNote.bind(reader, original.id, { text: '旧记录', expectedSequence: 1 });
    assert.throws(edit, checkProblem.bind(null, 409));
    assert.throws(note, checkProblem.bind(null, 409));
    assert.deepEqual(reader.get(original.id), saved);
}

function rollBackFailedEvent(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const original = store.create(draft);
    const database = new DatabaseSync(join(temporary.path, 'Conversations', original.id, 'task.sqlite'));

    try {
        database.exec(`
            CREATE TRIGGER fail_event BEFORE INSERT ON events
            BEGIN SELECT RAISE(ABORT, 'event failed'); END;
        `);
    } finally {
        database.close();
    }

    const edit = store.update.bind(store, original.id, { title: '失败', content: '不应保存', expectedSequence: 1 });
    assert.throws(edit, /event failed/);
    assert.deepEqual(store.get(original.id), original);
}

function rejectUnknownPaths(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const original = store.create(draft);
    const conversations = join(temporary.path, 'Conversations');
    const incomplete = randomUUID();
    const linked = randomUUID();
    mkdirSync(join(conversations, incomplete));
    symlinkSync(join(conversations, original.id), join(conversations, linked), 'junction');

    for (const id of [randomUUID(), incomplete, linked, '../Core', '..\\Core', conversations, original.id + '/.']) {
        assert.throws(store.get.bind(store, id), checkProblem.bind(null, 404));
        assert.throws(store.addNote.bind(store, id, { text: '无效', expectedSequence: 1 }), checkProblem.bind(null, 404));
    }

    assert.deepEqual(readdirSync(join(conversations, incomplete)), []);
    assert.equal(store.list().length, 1);
    assert.deepEqual(store.get(original.id), original);
}

function isolateDamagedTasks(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const original = store.create(draft);
    const directory = join(temporary.path, 'Conversations', randomUUID());
    const damaged = join(directory, 'task.sqlite');
    const bytes = Buffer.from('损坏的数据库样本'.repeat(16));
    mkdirSync(directory);
    writeFileSync(damaged, bytes);

    const summaries = store.list();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].id, original.id);
    assert.deepEqual(store.get(original.id), original);
    assert.deepEqual(readFileSync(damaged), bytes);
}

function isolateIncompleteSchemas(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const original = store.create(draft);
    const databases = new Map<string, Buffer>();

    for (const change of ['DROP TABLE events', 'ALTER TABLE task DROP COLUMN content', 'ALTER TABLE events DROP COLUMN text']) {
        const task = store.create(draft);
        const path = join(temporary.path, 'Conversations', task.id, 'task.sqlite');
        const database = new DatabaseSync(path);

        try {
            database.exec(change);
            const summary = database.prepare('SELECT title, createdAt, updatedAt, sequence FROM task WHERE id = ?');
            assert.ok(summary.get(task.id));
        } finally {
            database.close();
        }

        databases.set(path, readFileSync(path));
    }

    const reopened = new WorkbenchStore(temporary.path);
    const summaries = reopened.list();
    assert.equal(summaries.length, 1);
    assert.deepEqual(reopened.get(summaries[0].id), original);

    for (const [path, bytes] of databases) {
        assert.deepEqual(readFileSync(path), bytes);
    }
}

function persistSettings(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    assert.deepEqual(store.readSettings(), { planReviewLimit: 3, codeReviewLimit: 3 });

    store.saveSettings({ planReviewLimit: 1, codeReviewLimit: 20 });
    const settings = { planReviewLimit: 12, codeReviewLimit: 4 };
    assert.deepEqual(store.saveSettings(settings), settings);
    assert.deepEqual(new WorkbenchStore(temporary.path).readSettings(), settings);

    const core = join(temporary.path, 'Core');
    assert.deepEqual(readdirSync(core), ['settings.json']);

    const path = join(core, 'settings.json');
    const invalid = '{"planReviewLimit":0,"codeReviewLimit":2}';
    writeFileSync(path, invalid);
    assert.throws(store.readSettings.bind(store));
    assert.equal(readFileSync(path, 'utf8'), invalid);
}

function persistTimeouts(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const timeouts = { ...defaultTimeouts, verification: 1, plan_review: 1440, idle: 0 };
    const settings = { planReviewLimit: 3, codeReviewLimit: 5, timeouts };
    store.saveSettings(settings);
    assert.deepEqual(new WorkbenchStore(temporary.path).readSettings(), settings);

    const path = join(temporary.path, 'Core', 'settings.json');

    for (const value of [null, { code: 1 }, { ...timeouts, verification: 0 }]) {
        const invalid = JSON.stringify({ ...settings, timeouts: value });
        writeFileSync(path, invalid);
        assert.throws(store.readSettings.bind(store), /超时设置/);
        assert.equal(readFileSync(path, 'utf8'), invalid);
    }
}

function persistReviewModes(): void {

    using temporary = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(temporary.path);
    const settings = {
        planReviewLimit: 1, codeReviewLimit: 4, resultReviewLimit: 6,
        bContinuousPlanReview: true, bContinuousResultReview: false, bContinuousCodeReview: true
    };
    store.saveSettings(settings);
    assert.deepEqual(new WorkbenchStore(temporary.path).readSettings(), settings);
    const path = join(temporary.path, 'Core', 'settings.json');

    for (const bad of [{ bContinuousCodeReview: 'true' }, { bContinuousPlanReview: 1 }, { resultReviewLimit: 0 }]) {
        const invalid = JSON.stringify({ ...settings, ...bad });
        writeFileSync(path, invalid);
        assert.throws(store.readSettings.bind(store));
        assert.equal(readFileSync(path, 'utf8'), invalid);
    }
}

test('三类复审的持续模式与上限重启后均保留，拒绝损坏的配置', persistReviewModes);
test('重启保留各阶段超时和禁用的空闲超时，拒绝并保留损坏的超时设置', persistTimeouts);
test('重建实例后保留草稿和有序事件，任务之间独立且按最近活动排序', persistIndependentTasks);
test('过期的草稿和笔记均返回 409，已保存内容不变', rejectStaleChanges);
test('事件写入失败时同时回滚正文和序号', rollBackFailedEvent);
test('未知任务、越界路径、未完成目录和目录链接均不可访问', rejectUnknownPaths);
test('列表隔离损坏的任务数据库并保留文件原文', isolateDamagedTasks);
test('重启时跳过摘要可读但正文列、事件表或事件列缺失的任务，保留原库', isolateIncompleteSchemas);
test('审查设置支持默认值、重复保存和重启，保留损坏的文件', persistSettings);
