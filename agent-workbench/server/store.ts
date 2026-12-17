import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isCliTimeouts } from '../shared/timeouts.js';
import { isReviewLimit } from '../shared/contracts.js';
import type {
    AgentUpdate, ChatMessage, DraftInput, DraftUpdate, Execution, NoteInput, Preparation, Settings, TaskSnapshot, TaskSummary
} from '../shared/contracts.js';
import { readReviewOptions } from './input.js';
import { Problem } from './problem.js';
import type { CliBinding, CliChoice } from '../shared/cli.js';
import {
    appendNote, initializeTask, readListEntry, readSnapshot, reviseDraft, saveAgentEvent, saveExecution, saveProgress,
    saveReadyRole, transact, updateDraft
} from './storage/tasks.js';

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

    const settings: Settings = {
        planReviewLimit: Number(data.planReviewLimit),
        codeReviewLimit: Number(data.codeReviewLimit),
        ...readReviewOptions(data)
    };

    if ('timeouts' in data) {
        if (!isCliTimeouts(data.timeouts)) {
            throw new Error('设置文件中的超时设置无效。');
        }

        settings.timeouts = data.timeouts;
    }

    return settings;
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

        return this.createTask(randomUUID(), input, 'ready', [], bindings);
    }

    private createTask(id: string, input: DraftInput, status: string, choices: CliChoice[], bindings: CliBinding[]): TaskSnapshot {

        if (!taskId.test(id)) {
            throw new Problem(400, '任务编号无效。');
        }

        const directory = join(this.conversations, id);

        // 原子占用首次写入的编号，绝不复用已有目录或链接。
        try {
            mkdirSync(directory);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
                throw new Problem(409, '任务编号已存在，请刷新后重试。');
            }

            throw error;
        }

        // 先关闭已提交的数据库，再让任务列表看见它。
        const pending = join(directory, 'pending.sqlite');
        const initialize = initializeTask.bind(null, id, input, status, choices, bindings);
        const snapshot = transact(pending, true, initialize);
        renameSync(pending, join(directory, 'task.sqlite'));

        return snapshot;
    }

    public autosave(id: string, input: DraftUpdate, choices: CliChoice[]): TaskSnapshot {

        return this.saveDraft(id, input, 'draft', choices);
    }

    public submit(id: string, input: DraftUpdate, choices: CliChoice[]): TaskSnapshot {

        const status = choices.length === 0 ? 'ready' : 'preparing';
        let task = id;

        if (task === '') {
            task = randomUUID();
        }

        return this.saveDraft(task, input, status, choices);
    }

    private saveDraft(id: string, input: DraftUpdate, status: string, choices: CliChoice[]): TaskSnapshot {

        let snapshot: TaskSnapshot;

        if (input.expectedSequence === 0) {
            snapshot = this.createTask(id, input, status, choices, []);
        } else {
            const revise = reviseDraft.bind(null, id, input, status, choices);
            snapshot = transact(this.databasePath(id), true, revise);
        }

        return snapshot;
    }

    public progress(
        id: string, expectedSequence: number, status: string, preparation: Preparation,
        bindings: CliBinding[], choices?: CliChoice[]
    ): TaskSnapshot {

        const save = saveProgress.bind(null, id, expectedSequence, { status, preparation, bindings, choices });

        return transact(this.databasePath(id), true, save);
    }

    public execution(
        id: string, expectedSequence: number, status: string, execution: Execution, messages: ChatMessage[]
    ): TaskSnapshot {

        const save = saveExecution.bind(null, id, expectedSequence, status, execution, messages);

        return transact(this.databasePath(id), true, save);
    }

    public agentEvent(
        id: string, expectedSequence: number, messages: ChatMessage[], update?: AgentUpdate
    ): TaskSnapshot {

        const save = saveAgentEvent.bind(null, id, expectedSequence, { messages, update });

        return transact(this.databasePath(id), true, save);
    }

    public readyRole(
        id: string, expectedSequence: number, member: number, bExecutor: boolean, messages: ChatMessage[]
    ): TaskSnapshot {

        const save = saveReadyRole.bind(null, id, expectedSequence, member, bExecutor, messages);

        return transact(this.databasePath(id), true, save);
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
