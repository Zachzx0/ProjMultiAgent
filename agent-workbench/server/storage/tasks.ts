import { DatabaseSync } from 'node:sqlite';
import type {
    AgentUpdate, ChatMessage, DraftInput, DraftUpdate, Execution, NoteInput, Preparation, TaskEvent, TaskSnapshot, TaskSummary
} from '../../shared/contracts.js';
import { Problem } from '../problem.js';
import { withMemberRole } from '../../shared/agents.js';
import { agentName, chooseModel, taskChoice, taskOptions, type CliBinding, type CliChoice } from '../../shared/cli.js';

type Operation<T> = (database: DatabaseSync) => T;

const previewLimit = 72;

interface AgentEvent {
    messages: ChatMessage[];

    update?: AgentUpdate;
}

interface ProgressUpdate {
    status: string;

    preparation: Preparation;

    bindings: CliBinding[];

    choices?: CliChoice[];
}

interface PreparationState {
    choices?: CliChoice[];

    preparation?: Preparation;
}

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

    const summary = readSummary(id, database);

    if (summary.status !== undefined) {
        database.exec('SELECT choices, preparation FROM task LIMIT 0; SELECT payload FROM cli_bindings LIMIT 0;');
    }

    return summary;
}

function hasMessages(database: DatabaseSync): boolean {

    const column = database.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'messages'").get();

    return column !== undefined;
}

function readPreview(database: DatabaseSync): string {

    const source = hasMessages(database) ? 'coalesce(preview, text)' : 'text';
    const row = database.prepare(`
        SELECT substr(${source}, 1, ?) AS preview FROM events ORDER BY sequence DESC LIMIT 1
    `).get(previewLimit);
    let preview = '';

    if (row !== undefined) {
        preview = String(row.preview).replace(/\s+/gu, ' ').trim();
    }

    return preview;
}

function readSummary(id: string, database: DatabaseSync): TaskSummary {

    // 旧任务没有验证状态，读取时保持旧库不变。
    const column = database.prepare("SELECT 1 FROM pragma_table_info('task') WHERE name = 'status'").get();
    const status = column ? 'status' : 'NULL AS status';
    const row = database.prepare(`SELECT title, createdAt, updatedAt, sequence, ${status} FROM task WHERE id = ?`).get(id);

    if (row === undefined) {
        throw new Problem(404, '任务不存在。');
    }

    const summary: TaskSummary = {
        id,
        title: String(row.title),
        createdAt: String(row.createdAt),
        updatedAt: String(row.updatedAt),
        sequence: Number(row.sequence),
        preview: readPreview(database)
    };

    if (row.status !== null) {
        summary.status = String(row.status);
    }

    return summary;
}

function readState(summary: TaskSummary, database: DatabaseSync): PreparationState {

    const state: PreparationState = {};

    if (summary.status !== undefined) {
        const row = database.prepare('SELECT choices, preparation FROM task WHERE id = ?').get(summary.id);

        if (row === undefined) {
            throw new Problem(404, '任务不存在。');
        }

        if (row.choices !== null) {
            state.choices = JSON.parse(String(row.choices));
        }

        if (row.preparation !== null) {
            state.preparation = JSON.parse(String(row.preparation));
        }
    }

    return state;
}

function legacyMessages(snapshot: TaskSnapshot): void {

    // 旧库只保留最新正文和最近一轮验证结果。更早的事件继续显示原记录。
    let requirement;
    let terminal;

    for (const event of snapshot.events) {
        if (['created', 'submitted', 'edited'].includes(event.kind)) {
            requirement = event;
        }

        if (['ready', 'failed', 'interrupted'].includes(event.kind)) {
            terminal = event;
        }
    }

    if (requirement) {
        if (snapshot.status === 'draft') {
            requirement.messages = [];
        } else {
            requirement.messages = [{ role: 'user', text: snapshot.content }];
        }
    }

    // 尚在验证的旧任务由启动恢复流程在中断事件中记录本轮所有已完成结果。
    const results = [];

    if (snapshot.status !== 'preparing') {
        for (const binding of snapshot.bindings ?? []) {
            results.push(resultMessage(binding));
        }
    }

    if (results.length > 0) {
        if (terminal && terminal.kind === snapshot.status) {
            const role = terminal.kind === 'interrupted' ? 'system' : 'dispatch';
            terminal.messages = [...results, { role, text: terminal.text }];
        } else if (!terminal) {
            const first = snapshot.events[0];

            if (first && first.kind === 'created') {
                first.messages = [...(first.messages ?? []), ...results];
            }
        }
    }
}

function readBindings(database: DatabaseSync): CliBinding[] {

    const bindings: CliBinding[] = [];
    const table = database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cli_bindings'").get();

    if (table !== undefined) {
        const entries = database.prepare('SELECT payload FROM cli_bindings ORDER BY rowid').all();

        for (const entry of entries) {
            bindings.push(JSON.parse(String(entry.payload)));
        }
    }

    return bindings;
}

function hasExecutionSchema(database: DatabaseSync): boolean {

    const schema = database.prepare(`
        SELECT count(*) AS columns FROM pragma_table_info('task') WHERE name IN ('status', 'execution')
    `).get();

    if (schema === undefined) {
        throw new Error('无法读取任务表结构。');
    }

    return schema.columns === 2;
}

export function readSnapshot(id: string, database: DatabaseSync): TaskSnapshot {

    const summary = readSummary(id, database);
    const execution = hasExecutionSchema(database) ? 'execution' : 'NULL AS execution';
    const draft = database.prepare(`SELECT content, ${execution} FROM task WHERE id = ?`).get(id);

    if (draft === undefined) {
        throw new Problem(404, '任务不存在。');
    }

    const events: TaskEvent[] = [];
    const bHistory = hasMessages(database);
    const messages = bHistory ? 'messages' : 'NULL AS messages';
    const rows = database.prepare(`SELECT sequence, kind, text, createdAt, ${messages} FROM events ORDER BY sequence`).all();

    for (const row of rows) {
        const event: TaskEvent = {
            sequence: Number(row.sequence),
            kind: String(row.kind),
            text: String(row.text),
            createdAt: String(row.createdAt)
        };

        if (event.kind === 'note') {
            event.messages = [{ role: 'user', text: event.text }];
        } else if (row.messages !== null) {
            event.messages = JSON.parse(String(row.messages));
        }

        events.push(event);
    }

    const state = readState(summary, database);
    const snapshot: TaskSnapshot = { ...summary, ...state, content: String(draft.content), events };

    if (draft.execution !== null) {
        snapshot.execution = JSON.parse(String(draft.execution));
    }

    const bindings = readBindings(database);

    if (bindings.length > 0) {
        snapshot.bindings = bindings;
    }

    if (!bHistory) {
        legacyMessages(snapshot);
    }

    return snapshot;
}

function upgradeHistory(database: DatabaseSync, id: string): void {

    // 在首次写入的同一事务中保留旧正文和验证快照，避免编辑或续接覆盖历史。
    const { events } = readSnapshot(id, database);
    database.exec('ALTER TABLE events ADD COLUMN preview TEXT; ALTER TABLE events ADD COLUMN messages TEXT;');
    const insert = database.prepare('UPDATE events SET messages = ? WHERE sequence = ?');

    for (const event of events) {
        if (event.kind !== 'note') {
            if (event.messages) {
                insert.run(JSON.stringify(event.messages), event.sequence);
            }
        }
    }
}

function recordEvent(
    database: DatabaseSync, id: string, kind: string, text: string, messages: ChatMessage[] = []
): TaskSnapshot {

    const last = messages.at(-1);
    const preview = last === undefined ? null : last.text;

    database.prepare(`
        INSERT INTO events (sequence, kind, text, createdAt, preview, messages)
        SELECT sequence, ?, ?, updatedAt, substr(?, 1, ?), ? FROM task WHERE id = ?
    `).run(kind, text, preview, previewLimit, JSON.stringify(messages), id);

    return readSnapshot(id, database);
}

function dispatch(choices: CliChoice[], index: number, bRetry: boolean): ChatMessage {

    const { provider, model } = choices[index];
    const prefix = bRetry ? '重新核对' : '核对';
    const text = `${prefix} ${provider} / ${model} 的验证状态（${index + 1}/${choices.length}）。`;

    return { role: 'dispatch', text };
}

function resultMessage(binding: CliBinding): ChatMessage {

    const { config, verification } = binding;
    const name = agentName(config, verification) || config.name;
    const model = verification.provider + ' / ' + verification.model;
    const result = verification.bPassed ? '验证通过。' : '验证失败。';

    return { role: 'agent', name, model, text: result + verification.message };
}

function submissionMessages(input: DraftInput, choices: CliChoice[], bindings: CliBinding[]): ChatMessage[] {

    const messages: ChatMessage[] = [{ role: 'user', text: input.content }];

    if (choices.length > 0) {
        messages.push(dispatch(choices, 0, false));
    }

    for (const binding of bindings) {
        messages.push(resultMessage(binding));
    }

    return messages;
}

function storeDraft(
    database: DatabaseSync, id: string, input: DraftInput, status: string, choices: CliChoice[], bNew: boolean
): void {

    let preparation = null;
    let selection = null;

    if (status === 'preparing') {
        preparation = JSON.stringify({ completed: 0, total: choices.length, message: '准备验证所选模型。' });
    }

    if (status !== 'ready') {
        selection = JSON.stringify(choices.map(taskChoice));
    }

    if (bNew) {
        const now = new Date().toISOString();

        database.prepare(`
            INSERT INTO task (id, title, content, createdAt, updatedAt, sequence, status, choices, preparation)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(id, input.title, input.content, now, now, status, selection, preparation);
    } else {
        database.prepare(`
            UPDATE task SET title = ?, content = ?, status = ?, choices = ?, preparation = ? WHERE id = ?
        `).run(input.title, input.content, status, selection, preparation, id);
    }
}

function replaceBindings(database: DatabaseSync, bindings: CliBinding[]): void {

    database.exec('DELETE FROM cli_bindings');
    const insert = database.prepare('INSERT INTO cli_bindings (payload) VALUES (?)');

    for (const binding of bindings) {
        insert.run(JSON.stringify(binding));
    }
}

export function initializeTask(
    id: string, input: DraftInput, status: string, choices: CliChoice[], bindings: CliBinding[], database: DatabaseSync
): TaskSnapshot {

    database.exec(`
        CREATE TABLE task (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            createdAt TEXT NOT NULL,
            updatedAt TEXT NOT NULL,
            sequence INTEGER NOT NULL CHECK (sequence > 0),
            status TEXT NOT NULL,
            choices TEXT,
            preparation TEXT,
            execution TEXT
        ) STRICT;
        CREATE TABLE events (
            sequence INTEGER PRIMARY KEY,
            kind TEXT NOT NULL,
            text TEXT NOT NULL,
            createdAt TEXT NOT NULL,
            preview TEXT,
            messages TEXT
        ) STRICT;
        CREATE TABLE cli_bindings (payload TEXT NOT NULL) STRICT;
    `);

    storeDraft(database, id, input, status, choices, true);

    if (bindings.length > 0) {
        replaceBindings(database, bindings);
    }

    let messages: ChatMessage[] = [];

    if (status !== 'draft') {
        messages = submissionMessages(input, choices, bindings);
    }

    return recordEvent(database, id, 'created', '已创建任务草稿。', messages);
}

export function reviseDraft(
    id: string, input: DraftUpdate, status: string, choices: CliChoice[], database: DatabaseSync
): TaskSnapshot {

    if (readSummary(id, database).status !== 'draft') {
        throw new Problem(409, '任务已提交，不能再自动保存或重复提交。');
    }

    advanceSequence(database, id, input.expectedSequence);
    storeDraft(database, id, input, status, choices, false);

    let snapshot: TaskSnapshot;

    if (status === 'draft') {
        snapshot = readSnapshot(id, database);
    } else {
        const messages = submissionMessages(input, choices, []);
        snapshot = recordEvent(database, id, 'submitted', '已提交任务草稿。', messages);
    }

    return snapshot;
}

function checkTransition(current: TaskSummary, state: PreparationState, update: ProgressUpdate): void {

    const { status, preparation, choices, bindings } = update;

    if (current.status === 'preparing') {
        if (!['preparing', 'ready', 'failed', 'interrupted'].includes(status)) {
            throw new Problem(409, '验证状态无效。');
        }

        if (choices !== undefined) {
            throw new Problem(409, '验证期间不能更改模型。');
        }

        if (state.preparation !== undefined) {
            if (preparation.completed < state.preparation.completed) {
                throw new Problem(409, '验证进度不能倒退。');
            }
        }
    } else if (current.status === 'failed' || current.status === 'interrupted') {
        if (status !== 'preparing') {
            throw new Problem(409, '请先重新开始验证。');
        }

        if (bindings.length !== 0) {
            throw new Problem(409, '重新验证时需清空上次结果。');
        }
    } else {
        throw new Problem(409, '当前任务无法更新验证进度。');
    }

    const selection = choices ?? state.choices ?? [];

    if (preparation.total === 0 || preparation.total !== selection.length) {
        throw new Problem(409, '验证总数与所选模型不符。');
    }

    if (preparation.completed !== bindings.length) {
        throw new Problem(409, '验证进度与结果不符。');
    }

    if (preparation.completed > preparation.total) {
        throw new Problem(409, '验证进度与结果不符。');
    }

    if (status === 'ready') {
        if (preparation.completed !== preparation.total) {
            throw new Problem(409, '模型验证尚未完成。');
        }

        for (const binding of bindings) {
            if (!binding.verification.bPassed) {
                throw new Problem(409, '模型验证未通过。');
            }
        }
    }
}

function progressMessages(state: PreparationState, update: ProgressUpdate, bRetry: boolean): ChatMessage[] {

    // 验证回调提供本轮累计结果，最后一个模型随终态一起写入。
    let previous = 0;

    if (state.preparation !== undefined) {
        previous = state.preparation.completed;
    }

    const messages = update.bindings.slice(previous).map(resultMessage);
    const { completed, message } = update.preparation;

    if (update.status === 'preparing') {
        const choices = update.choices ?? state.choices ?? [];

        if (bRetry) {
            messages.push(dispatch(choices, 0, true));
        } else if (    completed > previous
                   &&  completed < choices.length) {
            messages.push(dispatch(choices, completed, false));
        }
    } else {
        const role = update.status === 'interrupted' ? 'system' : 'dispatch';
        messages.push({ role, text: message });
    }

    return messages;
}

export function saveProgress(
    id: string, expectedSequence: number, update: ProgressUpdate, database: DatabaseSync
): TaskSnapshot {

    const current = readSummary(id, database);
    const state = readState(current, database);
    checkTransition(current, state, update);

    // 旧库的 completed 只表示已检查的数量，之前没有相应的逐项消息。
    const bRecorded = hasMessages(database);
    advanceSequence(database, id, expectedSequence);

    if (update.choices !== undefined) {
        const selection = JSON.stringify(update.choices.map(taskChoice));
        database.prepare('UPDATE task SET choices = ? WHERE id = ?').run(selection, id);
    }

    const { completed, total, message } = update.preparation;
    database.prepare('UPDATE task SET status = ?, preparation = ? WHERE id = ?')
        .run(update.status, JSON.stringify({ completed, total, message }), id);
    replaceBindings(database, update.bindings);

    const bRetry = current.status !== 'preparing';
    const history = bRecorded ? state : { choices: state.choices };
    const messages = progressMessages(history, update, bRetry);
    let snapshot: TaskSnapshot;

    if (messages.length === 0) {
        snapshot = readSnapshot(id, database);
    } else {
        const kind = current.status === update.status ? 'progress' : update.status;
        snapshot = recordEvent(database, id, kind, message, messages);
    }

    return snapshot;
}

function checkExecutionTransition(database: DatabaseSync, current: TaskSummary, status: string): void {

    const source = current.status ?? '';

    if (status === 'running') {
        if (!['ready', 'running', 'execution_failed', 'execution_interrupted', 'awaiting_review', 'completed'].includes(source)) {
            throw new Problem(409, '当前任务无法开始执行。');
        }

        const bindings = readBindings(database);

        if (bindings.length === 0) {
            throw new Problem(409, '请先绑定已验证的模型。');
        }

        for (const binding of bindings) {
            if (!binding.verification.bPassed) {
                throw new Problem(409, '模型验证未通过。');
            }
        }
    } else if (source === 'running') {
        if (!['completed', 'awaiting_review', 'execution_failed', 'execution_interrupted'].includes(status)) {
            throw new Problem(409, '执行状态无效。');
        }
    } else if (    source === 'awaiting_review'
               ||  source === 'completed') {
        if (status !== 'completed') {
            throw new Problem(409, '审查状态无效。');
        }
    } else {
        throw new Problem(409, '当前任务无法更新执行进度。');
    }
}

export function saveExecution(
    id: string, expectedSequence: number, status: string, execution: Execution, messages: ChatMessage[], database: DatabaseSync
): TaskSnapshot {

    checkExecutionTransition(database, readSummary(id, database), status);
    advanceSequence(database, id, expectedSequence);

    if (!hasExecutionSchema(database)) {
        database.exec('ALTER TABLE task ADD COLUMN execution TEXT');
    }

    database.prepare('UPDATE task SET status = ?, execution = ? WHERE id = ?')
        .run(status, JSON.stringify(execution), id);

    return recordEvent(database, id, 'execution', execution.message, messages);
}

function checkTeamTransition(current: TaskSummary, stage: string, update: AgentUpdate): void {

    if (!['running', 'execution_failed', 'execution_interrupted', 'awaiting_review'].includes(current.status ?? '')) {
        throw new Problem(409, '当前任务无法调整成员。');
    }

    if (!['plan', 'plan_review', 'code', 'code_review'].includes(stage)) {
        throw new Problem(409, '当前阶段无法调整成员。');
    }

    if (update.status !== current.status) {
        if (!['execution_interrupted', 'awaiting_review', 'completed'].includes(update.status)) {
            throw new Problem(409, '调整成员时执行状态无效。');
        }
    }

    if (update.bindings.length === 0) {
        throw new Problem(409, '至少需要保留一位成员。');
    }

    for (const binding of update.bindings) {
        if (!binding.verification.bPassed) {
            throw new Problem(409, '模型验证未通过。');
        }
    }
}

function teamChoices(bindings: CliBinding[]): CliChoice[] {

    const choices: CliChoice[] = [];

    for (const binding of bindings) {
        choices.push({ ...chooseModel(binding.config, binding.verification), ...taskOptions(binding) });
    }

    return choices;
}

// 已验证、尚未执行的任务没有执行进度。切换角色只改成员快照和选择，不创建执行记录。
export function saveReadyRole(
    id: string, expectedSequence: number, member: number, bExecutor: boolean, messages: ChatMessage[], database: DatabaseSync
): TaskSnapshot {

    const current = readSummary(id, database);

    if (current.status !== 'ready') {
        throw new Problem(409, '任务进度已变化，请重新确认角色。');
    }

    const bindings = readBindings(database);
    const binding = bindings[member];

    if (member === 0) {
        throw new Problem(400, '请选择非主办成员。');
    }

    if (!binding) {
        throw new Problem(400, '找不到指定的成员。');
    }

    if (!binding.verification.bPassed) {
        throw new Problem(409, '请先完成成员验证。');
    }

    advanceSequence(database, id, expectedSequence);
    bindings[member] = withMemberRole(binding, bExecutor);
    database.prepare('UPDATE task SET choices = ? WHERE id = ?').run(JSON.stringify(teamChoices(bindings)), id);
    replaceBindings(database, bindings);

    return recordEvent(database, id, 'team', '已修改成员角色。', messages);
}

function saveTeam(database: DatabaseSync, current: TaskSummary, update: AgentUpdate): void {

    if (!hasExecutionSchema(database)) {
        throw new Problem(409, '任务尚未开始执行。');
    }

    const row = database.prepare("SELECT json_extract(execution, '$.stage') AS stage FROM task WHERE id = ?").get(current.id);

    if (row === undefined) {
        throw new Problem(404, '任务不存在。');
    }

    checkTeamTransition(current, String(row.stage), update);
    const choices = teamChoices(update.bindings);
    const { preparation } = readState(current, database);
    let progress = null;

    if (preparation !== undefined) {
        progress = JSON.stringify({ ...preparation, completed: choices.length, total: choices.length });
    }

    database.prepare(`
        UPDATE task SET status = ?, execution = ?, choices = ?, preparation = ? WHERE id = ?
    `).run(update.status, JSON.stringify(update.execution), JSON.stringify(choices), progress, current.id);

    replaceBindings(database, update.bindings);
}

export function saveAgentEvent(
    id: string, expectedSequence: number, event: AgentEvent, database: DatabaseSync
): TaskSnapshot {

    const current = readSummary(id, database);
    const allowed = ['ready', 'running', 'execution_failed', 'execution_interrupted', 'awaiting_review', 'completed'];

    if (!allowed.includes(current.status ?? '')) {
        throw new Problem(409, '当前任务无法与成员对话。');
    }

    advanceSequence(database, id, expectedSequence);
    let kind = 'agent_chat';
    let text = '成员对话';

    const { messages, update } = event;

    if (update !== undefined) {
        saveTeam(database, current, update);
        kind = 'team';
        text = update.execution.message;
    }

    return recordEvent(database, id, kind, text, messages);
}

function checkEditable(id: string, database: DatabaseSync): void {

    const { status } = readSummary(id, database);

    if (status === 'draft' || status === 'preparing') {
        throw new Problem(409, '请先提交草稿并等待验证结束。');
    }

    if (status === 'running') {
        throw new Problem(409, '执行期间不能编辑任务或添加备注。');
    }
}

function advanceSequence(database: DatabaseSync, id: string, expectedSequence: number): void {

    if (!hasMessages(database)) {
        upgradeHistory(database, id);
    }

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

    checkEditable(id, database);
    advanceSequence(database, id, input.expectedSequence);

    if (hasExecutionSchema(database)) {
        database.prepare(`
            UPDATE task SET status = 'ready', execution = NULL
            WHERE id = ? AND execution IS NOT NULL AND (title <> ? OR content <> ?)
        `).run(id, input.title, input.content);
    }

    database.prepare('UPDATE task SET title = ?, content = ? WHERE id = ?').run(input.title, input.content, id);

    return recordEvent(database, id, 'edited', '已更新任务草稿。', [{ role: 'user', text: input.content }]);
}

export function appendNote(id: string, input: NoteInput, database: DatabaseSync): TaskSnapshot {

    checkEditable(id, database);
    advanceSequence(database, id, input.expectedSequence);

    return recordEvent(database, id, 'note', input.text);
}
