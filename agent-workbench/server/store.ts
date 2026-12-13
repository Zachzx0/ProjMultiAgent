import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isReviewLimit } from '../shared/contracts.js';
import type { DraftInput, DraftUpdate, NoteInput, Settings, TaskSnapshot, TaskSummary } from '../shared/contracts.js';
import { Problem } from './problem.js';
import type { CliBinding } from '../shared/cli.js';
import { appendNote, initializeTask, readListEntry, readSnapshot, transact, updateDraft } from './storage/tasks.js';

const taskId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function ensureDirectory(path: string): void {

    mkdirSync(path, { recursive: true });

    if (!lstatSync(path).isDirectory()) {
        throw new Error('存储路径必须是本地目录，不能使用链接。');
    }
}

function hasTask(root: string, id: string): boolean {

    let bFound = false;

    do {
        if (!taskId.test(id)) {
            break;
        }

        const folder = join(root, id);
        const directory = lstatSync(folder, { throwIfNoEntry: false });

        if (directory === undefined) {
            break;
        }

        if (!directory.isDirectory()) {
            break;
        }

        const file = lstatSync(join(folder, 'task.sqlite'), { throwIfNoEntry: false });

        if (file === undefined) {
            break;
        }

        if (!file.isFile()) {
            break;
        }

        bFound = file.nlink === 1;
    } while (false);

    return bFound;
}

function isDamagedTask(error: unknown): boolean {

    let bDamaged = false;

    if (error instanceof Problem) {
        bDamaged = error.status === 404;
    } else if (error instanceof Error) {

        if ('errcode' in error) {
            // SQLITE_ERROR 也可能表示查询本身出错，只隔离缺表和缺列的旧库。
            if (error.errcode === 1) {
                bDamaged = /^no such (table|column):/.test(error.message);
            } else {
                // SQLITE_CORRUPT 或 SQLITE_NOTADB
                bDamaged = error.errcode === 11 || error.errcode === 26;
            }
        }
    }

    return bDamaged;
}

function newestFirst(left: TaskSummary, right: TaskSummary): number {

    return right.updatedAt.localeCompare(left.updatedAt);
}

function parseSettings(text: string): Settings {

    const data: unknown = JSON.parse(text);

    if (typeof data !== 'object' || data === null) {
        throw new Error('设置文件格式错误。');
    }

    if (!('planReviewLimit' in data)) {
        throw new Error('设置文件缺少计划审查次数。');
    }

    if (!isReviewLimit(data.planReviewLimit)) {
        throw new Error('设置文件中的计划审查次数超出范围。');
    }

    if (!('codeReviewLimit' in data)) {
        throw new Error('设置文件缺少代码审查次数。');
    }

    if (!isReviewLimit(data.codeReviewLimit)) {
        throw new Error('设置文件中的代码审查次数超出范围。');
    }

    return { planReviewLimit: Number(data.planReviewLimit), codeReviewLimit: Number(data.codeReviewLimit) };
}

export class WorkbenchStore {
    private readonly conversations: string;

    private readonly settingsPath: string;

    public constructor(savedRoot: string) {

        if (!isAbsolute(savedRoot)) {
            throw new Error('Saved 目录必须使用绝对路径。');
        }

        const root = resolve(savedRoot);
        const core = join(root, 'Core');
        this.conversations = join(root, 'Conversations');
        this.settingsPath = join(core, 'settings.json');

        ensureDirectory(root);
        ensureDirectory(core);
        ensureDirectory(this.conversations);
    }

    private databasePath(id: string): string {

        if (!hasTask(this.conversations, id)) {
            throw new Problem(404, '任务不存在。');
        }

        return join(this.conversations, id, 'task.sqlite');
    }

    public list(): TaskSummary[] {

        const tasks: TaskSummary[] = [];

        for (const id of readdirSync(this.conversations)) {
            if (!hasTask(this.conversations, id)) {
                continue;
            }

            try {
                const path = join(this.conversations, id, 'task.sqlite');
                tasks.push(transact(path, false, readListEntry.bind(null, id)));
            } catch (error) {
                if (!isDamagedTask(error)) {
                    throw error;
                }

                console.warn('任务数据库损坏或结构不完整，已跳过任务', id);
            }
        }

        return tasks.sort(newestFirst);
    }

    public get(id: string): TaskSnapshot {

        return transact(this.databasePath(id), false, readSnapshot.bind(null, id));
    }

    public create(input: DraftInput, bindings: CliBinding[] = []): TaskSnapshot {

        const id = randomUUID();
        const directory = join(this.conversations, id);
        mkdirSync(directory);

        // 先关闭已提交的数据库，再让任务列表看见它。
        const pending = join(directory, 'pending.sqlite');
        const snapshot = transact(pending, true, initializeTask.bind(null, id, input, bindings));
        renameSync(pending, join(directory, 'task.sqlite'));

        return snapshot;
    }

    public update(id: string, input: DraftUpdate): TaskSnapshot {

        return transact(this.databasePath(id), true, updateDraft.bind(null, id, input));
    }

    public addNote(id: string, input: NoteInput): TaskSnapshot {

        return transact(this.databasePath(id), true, appendNote.bind(null, id, input));
    }

    public readSettings(): Settings {

        const file = lstatSync(this.settingsPath, { throwIfNoEntry: false });
        let settings = { planReviewLimit: 3, codeReviewLimit: 3 };

        if (file !== undefined) {

            if (!file.isFile()) {
                throw new Error('设置路径必须是普通文件。');
            }

            settings = parseSettings(readFileSync(this.settingsPath, 'utf8'));
        }

        return settings;
    }

    public saveSettings(input: Settings): Settings {

        const temporary = this.settingsPath + '.' + randomUUID() + '.tmp';
        const text = JSON.stringify(input, null, 2) + '\n';
        writeFileSync(temporary, text, { flag: 'wx', flush: true });

        try {
            renameSync(temporary, this.settingsPath);
        } catch (error) {
            unlinkSync(temporary);
            throw error;
        }

        return input;
    }
}
