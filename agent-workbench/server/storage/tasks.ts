import { DatabaseSync } from 'node:sqlite';
import type { DraftInput, DraftUpdate, NoteInput, TaskEvent, TaskSnapshot, TaskSummary } from '../../shared/contracts.js';
import { Problem } from '../problem.js';
import type { CliBinding } from '../../shared/cli.js';

type Operation<T> = (database: DatabaseSync) => T;

export function transact<T>(path: string, bWrite: boolean, operation: Operation<T>): T {

    const database = new DatabaseSync(path, { readOnly: !bWrite });
    let result: T;

    try {
        database.exec(bWrite ? 'BEGIN IMMEDIATE' : 'BEGIN');
        result = operation(database);
        database.exec('COMMIT');
    } catch (error) {
        if (database.isTransaction) {
            database.exec('ROLLBACK');
        }

        throw error;
    } finally {
        database.close();
    }

    return result;
}

export function readListEntry(id: string, database: DatabaseSync): TaskSummary {

    // 仅检查打开任务所需的列，不加载正文或事件历史。
    database.exec(`
        SELECT content FROM task LIMIT 0;
        SELECT sequence, kind, text, createdAt FROM events LIMIT 0;
    `);

    return readSummary(id, database);
}

function readSummary(id: string, database: DatabaseSync): TaskSummary {

    const row = database.prepare('SELECT title, createdAt, updatedAt, sequence FROM task WHERE id = ?').get(id);

    if (row === undefined) {
        throw new Problem(404, '任务不存在。');
    }

    return {
        id,
        title: String(row.title),
        createdAt: String(row.createdAt),
        updatedAt: String(row.updatedAt),
        sequence: Number(row.sequence)
    };
}

export function readSnapshot(id: string, database: DatabaseSync): TaskSnapshot {

    const summary = readSummary(id, database);
    const draft = database.prepare('SELECT content FROM task WHERE id = ?').get(id);

    if (draft === undefined) {
        throw new Problem(404, '任务不存在。');
    }

    const events: TaskEvent[] = [];
    const rows = database.prepare('SELECT sequence, kind, text, createdAt FROM events ORDER BY sequence').all();

    for (const row of rows) {
        events.push({
            sequence: Number(row.sequence),
            kind: String(row.kind),
            text: String(row.text),
            createdAt: String(row.createdAt)
        });
    }

    const snapshot: TaskSnapshot = { ...summary, content: String(draft.content), events };
    const table = database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cli_bindings'").get();

    if (table) {
        const entries = database.prepare('SELECT payload FROM cli_bindings ORDER BY rowid').all();
        snapshot.bindings = [];

        for (const entry of entries) {
            snapshot.bindings.push(JSON.parse(String(entry.payload)));
        }
    }

    return snapshot;
}

function recordEvent(database: DatabaseSync, id: string, kind: string, text: string): TaskSnapshot {

    database.prepare(`
        INSERT INTO events (sequence, kind, text, createdAt)
        SELECT sequence, ?, ?, updatedAt FROM task WHERE id = ?
    `).run(kind, text, id);

    return readSnapshot(id, database);
}

export function initializeTask(id: string, input: DraftInput, bindings: CliBinding[], database: DatabaseSync): TaskSnapshot {

    database.exec(`
        CREATE TABLE task (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            createdAt TEXT NOT NULL,
            updatedAt TEXT NOT NULL,
            sequence INTEGER NOT NULL CHECK (sequence > 0)
        ) STRICT;
        CREATE TABLE events (
            sequence INTEGER PRIMARY KEY,
            kind TEXT NOT NULL,
            text TEXT NOT NULL,
            createdAt TEXT NOT NULL
        ) STRICT;
    `);

    if (bindings.length > 0) {
        database.exec('CREATE TABLE cli_bindings (payload TEXT NOT NULL) STRICT');
        const insert = database.prepare('INSERT INTO cli_bindings (payload) VALUES (?)');

        for (const binding of bindings) {
            insert.run(JSON.stringify(binding));
        }
    }

    const now = new Date().toISOString();

    database.prepare(`
        INSERT INTO task (id, title, content, createdAt, updatedAt, sequence)
        VALUES (?, ?, ?, ?, ?, 1)
    `).run(id, input.title, input.content, now, now);

    return recordEvent(database, id, 'created', '已创建任务草稿。');
}

function advanceSequence(database: DatabaseSync, id: string, expectedSequence: number): void {

    const result = database.prepare(`
        UPDATE task SET sequence = sequence + 1, updatedAt = ?
        WHERE id = ? AND sequence = ?
    `).run(new Date().toISOString(), id, expectedSequence);

    if (result.changes === 0) {
        readSummary(id, database);
        throw new Problem(409, '任务已更新，请刷新后重试。');
    }
}

export function updateDraft(id: string, input: DraftUpdate, database: DatabaseSync): TaskSnapshot {

    advanceSequence(database, id, input.expectedSequence);

    database.prepare('UPDATE task SET title = ?, content = ? WHERE id = ?').run(input.title, input.content, id);

    return recordEvent(database, id, 'edited', '已更新任务草稿。');
}

export function appendNote(id: string, input: NoteInput, database: DatabaseSync): TaskSnapshot {

    advanceSequence(database, id, input.expectedSequence);

    return recordEvent(database, id, 'note', input.text);
}
