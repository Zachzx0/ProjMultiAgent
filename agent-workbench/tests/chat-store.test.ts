import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { WorkbenchStore } from '../server/store.js';
import { recoverPreparations, retryPreparation } from '../server/preparation.js';
import type { CliBinding, CliChoice } from '../shared/cli.js';

const temporaryPrefix = join(tmpdir(), 'workbench-chat-');
const draft = { title: '需求', content: '  原始内容\n第二行', expectedSequence: 0 };
const first = { id: 'one', revision: 1, provider: 'local', model: 'alpha' };
const second = { ...first, model: 'beta' };

function verification(choice: CliChoice, bPassed: boolean, agentName = ''): CliBinding {

    const { provider, model } = choice;
    const message = bPassed ? '校验码正确。' : '未返回校验码。';

    return {
        config: {
            id: choice.id, revision: choice.revision, name: '模拟入口', template: 'custom', executable: '私有路径',
            versionArgs: [], helpArgs: [], runArgs: ['私有参数'], resumeArgs: [], format: 'json',
            models: [{ provider, model, agentName }]
        },
        verification: {
            provider, model, bPassed, message, actualModel: model, checkedAt: '2026-12-12', bSession: false
        }
    };
}

function preserveUserMessages(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const id = randomUUID();
    const saved = store.autosave(id, { ...draft, content: '未提交' }, []);
    const revised = store.autosave(id, { ...draft, expectedSequence: saved.sequence }, []);
    assert.deepEqual(revised.events[0].messages, []);
    assert.deepEqual(revised.events, saved.events);

    const submitted = store.submit(id, { ...draft, expectedSequence: revised.sequence }, []);
    assert.equal(submitted.events[1].kind, 'submitted');
    assert.equal(submitted.events[1].sequence, 3);
    assert.deepEqual(submitted.events[1].messages, [{ role: 'user', text: draft.content }]);
    assert.equal(submitted.preview, '原始内容 第二行');

    const content = '新要求 ' + '🌿'.repeat(80);
    const edited = store.update(id, { ...draft, content, expectedSequence: submitted.sequence });
    assert.deepEqual(edited.events.slice(0, -1), submitted.events);
    assert.deepEqual(edited.events[2].messages, [{ role: 'user', text: content }]);
    assert.equal(edited.preview, '新要求 ' + '🌿'.repeat(68));
    assert.equal(store.list()[0].preview, edited.preview);

    const text = "  补充 '细节'\n  下一行 ";
    const latest = store.addNote(id, { text, expectedSequence: edited.sequence });
    assert.deepEqual(latest.events[3].messages, [{ role: 'user', text }]);
    assert.deepEqual(latest.events.slice(0, -1), edited.events);
    assert.equal(latest.preview, "补充 '细节' 下一行");
    assert.equal(store.list()[0].preview, latest.preview);
    assert.deepEqual(new WorkbenchStore(root.path).get(id), latest);
}

function preserveVerificationHistory(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const initial = store.submit('', draft, [first, second]);
    const { id } = initial;
    const started = initial.events[0].messages;
    assert.ok(started);
    assert.deepEqual(started[0], { role: 'user', text: draft.content });
    assert.equal(started[1].role, 'dispatch');
    assert.match(started[1].text, /local \/ alpha/);
    assert.equal(initial.preview, started[1].text);

    const alpha = verification(first, true, '规划师');
    const partial = { completed: 1, total: 2, message: '继续验证' };
    const next = store.progress(id, initial.sequence, 'preparing', partial, [alpha]);
    const messages = next.events[1].messages;
    assert.ok(messages);
    assert.deepEqual(messages[0], { role: 'agent', name: '规划师', model: 'local / alpha', text: '验证通过。校验码正确。' });
    assert.equal(messages[1].role, 'dispatch');
    assert.match(messages[1].text, /local \/ beta/);

    const repeated = store.progress(id, next.sequence, 'preparing', partial, [alpha]);
    assert.deepEqual(repeated.events, next.events);
    const rejected = { completed: 2, total: 2, message: 'beta 验证失败。' };
    const failed = store.progress(id, repeated.sequence, 'failed', rejected, [alpha, verification(second, false)]);
    assert.deepEqual(failed.events[2].messages, [
        { role: 'agent', name: '模拟入口', model: 'local / beta', text: '验证失败。未返回校验码。' },
        { role: 'dispatch', text: rejected.message }
    ]);

    const retry = { completed: 0, total: 1, message: '重新验证' };
    const restarted = store.progress(id, failed.sequence, 'preparing', retry, [], [second]);
    assert.equal(restarted.bindings, undefined);
    assert.deepEqual(restarted.events.slice(0, -1), failed.events);
    const scheduled = restarted.events[3].messages;
    assert.ok(scheduled);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].role, 'dispatch');
    assert.match(scheduled[0].text, /local \/ beta/);

    const complete = { completed: 1, total: 1, message: '全部通过。' };
    const ready = store.progress(id, restarted.sequence, 'ready', complete, [verification(second, true, '复核员')]);
    assert.deepEqual(ready.events.slice(0, -1), restarted.events);
    assert.deepEqual(ready.events[4].messages, [
        { role: 'agent', name: '复核员', model: 'local / beta', text: '验证通过。校验码正确。' },
        { role: 'dispatch', text: complete.message }
    ]);
    assert.doesNotMatch(JSON.stringify(ready.events), /私有路径|私有参数/);
    assert.equal(ready.preview, complete.message);
    assert.deepEqual(new WorkbenchStore(root.path).get(id), ready);
}

function readLegacyHistory(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const { id } = store.create(draft);
    const text = '旧备注';
    store.addNote(id, { text, expectedSequence: 1 });
    const path = join(root.path, 'Conversations', id, 'task.sqlite');
    const database = new DatabaseSync(path);

    try {
        database.exec('ALTER TABLE events DROP COLUMN preview; ALTER TABLE events DROP COLUMN messages;');
    } finally {
        database.close();
    }

    const bytes = readFileSync(path);
    const legacy = store.get(id);
    assert.deepEqual(legacy.events[0].messages, [{ role: 'user', text: draft.content }]);
    assert.deepEqual(legacy.events[1].messages, [{ role: 'user', text }]);
    assert.equal(store.list()[0].preview, text);
    assert.deepEqual(readFileSync(path), bytes);

    const content = '更新后的要求';
    const updated = store.update(id, { ...draft, content, expectedSequence: legacy.sequence });
    assert.deepEqual(updated.events.slice(0, -1), legacy.events);
    assert.deepEqual(updated.events[2].messages, [{ role: 'user', text: content }]);
    assert.equal(store.list()[0].preview, content);
    assert.deepEqual(new WorkbenchStore(root.path).get(id), updated);
}

function showLegacyResults(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const id = randomUUID();
    const saved = store.autosave(id, draft, [first, second]);
    const task = store.submit(id, { ...draft, expectedSequence: saved.sequence }, [first, second]);
    const bindings = [verification(first, true, '需求讨论'), verification(second, true, '方案设计')];
    const finished = { completed: 2, total: 2, message: '已通过全部模型验证。' };
    store.progress(id, task.sequence, 'ready', finished, bindings);
    const path = join(root.path, 'Conversations', id, 'task.sqlite');
    const database = new DatabaseSync(path);

    try {
        database.exec('ALTER TABLE events DROP COLUMN preview; ALTER TABLE events DROP COLUMN messages;');
    } finally {
        database.close();
    }

    const bytes = readFileSync(path);
    const legacy = store.get(id);
    const messages = legacy.events[2].messages;
    assert.ok(messages);
    assert.equal(messages.length, 3);
    assert.equal(messages[0].name, '需求讨论');
    assert.equal(messages[1].name, '方案设计');
    assert.deepEqual(messages[2], { role: 'dispatch', text: finished.message });
    assert.equal(legacy.events[0].messages, undefined);
    assert.deepEqual(legacy.events[1].messages, [{ role: 'user', text: draft.content }]);
    assert.deepEqual(readFileSync(path), bytes);

    const updated = store.update(id, { ...draft, content: '新要求', expectedSequence: legacy.sequence });
    assert.deepEqual(updated.events.slice(0, 3), legacy.events);
    assert.deepEqual(store.get(id), updated);
}

function recoverLegacyAttempt(): void {

    using root = mkdtempDisposableSync(temporaryPrefix);
    const store = new WorkbenchStore(root.path);
    const task = store.submit('', draft, [first, second]);
    const { id } = task;
    const start = { completed: 0, total: 2, message: '本轮失败。' };
    const failed = store.progress(id, task.sequence, 'failed', start, []);
    const retry = retryPreparation(store, id, failed.sequence);
    const firstResult = verification(first, true, '复核员');
    const progress = { completed: 1, total: 2, message: '继续验证。' };
    store.progress(id, retry.sequence, 'preparing', progress, [firstResult]);
    const path = join(root.path, 'Conversations', id, 'task.sqlite');
    const database = new DatabaseSync(path);

    try {
        database.exec(`
            DELETE FROM events WHERE kind = 'progress';
            ALTER TABLE events DROP COLUMN preview;
            ALTER TABLE events DROP COLUMN messages;
        `);
    } finally {
        database.close();
    }

    recoverPreparations(store);
    const interrupted = store.get(id);
    const next = retryPreparation(store, id, interrupted.sequence);
    assert.equal(next.bindings, undefined);
    assert.deepEqual(next.events[0].messages, [{ role: 'user', text: draft.content }]);
    const receipt = next.events[3];
    assert.equal(receipt.kind, 'interrupted');
    assert.ok(receipt.messages);
    assert.equal(receipt.messages.length, 2);
    assert.equal(receipt.messages[0].name, '复核员');
    assert.equal(receipt.messages[1].role, 'system');
}

test('旧任务恢复后再次重试，保留上次中断前已完成的验证', recoverLegacyAttempt);
test('浏览旧任务时只读展示各个模型的结果，首次编辑保留旧正文和验证快照', showLegacyResults);
test('自动保存不发送消息，提交、编辑和备注分别保留原文和单行预览', preserveUserMessages);
test('验证按顺序记录调度与各模型的结果，重试后保留失败记录和原有名称', preserveVerificationHistory);
test('读旧库不写入或补造历史，后续更新开始存储新消息', readLegacyHistory);
