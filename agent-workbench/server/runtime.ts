import { AgentActions } from './agents.js';
import type { Execution, TaskSnapshot } from '../shared/contracts.js';
import { sameReviewSettings } from '../shared/reviews.js';
import { sameTimeouts } from '../shared/timeouts.js';
import { ChangeFeed, type EventListener } from './events.js';
import { selectDirectory } from './directory.js';
import { prepareExecution, recoverExecutions, TaskExecution, type Job } from './execution.js';
import {
    autosaveInput, draftUpdate, expectedSequence, maxBytes, noteInput, requireObject, settingsInput, submission
} from './input.js';
import { Problem } from './problem.js';
import { recoverPreparations, retryPreparation, TaskPreparation } from './preparation.js';
import { WorkbenchStore } from './store.js';
import { CliService, readChoices } from './cli/service.js';
import { checkpoint } from './workflow.js';
import { commitChanges, previewDiff, revertChanges } from './versioning.js';
import { projectDirectory } from './project.js';
import { readProfile, saveProfile } from './profiles.js';
import { recommendProfile } from './advisor.js';

type Fields = Record<string, unknown>;
type CliFactory = (savedRoot: string, store: WorkbenchStore) => CliService;

export interface RuntimeReply {
    status: number;

    body: unknown;
}

function defaultCli(savedRoot: string, store: WorkbenchStore): CliService {

    return new CliService(savedRoot, store);
}

function disconnected(): void {

    // 任务已结束，没有要取消的订阅。
}

export class WorkbenchRuntime {
    private readonly controller = new AbortController();

    private readonly lifetime = this.controller.signal;

    private readonly feed = new ChangeFeed();

    private readonly jobs = new Map<string, Job>();

    private readonly pending = new Set<Promise<unknown>>();

    private readonly store: WorkbenchStore;

    private readonly cli: CliService;

    private readonly agents: AgentActions;

    private bStarted = false;

    private bClosing = false;

    private shutdown = Promise.resolve();

    public constructor(private readonly savedRoot: string, cliFactory: CliFactory = defaultCli) {

        this.store = new WorkbenchStore(savedRoot);
        this.cli = cliFactory(savedRoot, this.store);
        this.agents = new AgentActions(this.store, this.cli, savedRoot, this.jobs, this.feed, this.lifetime);
    }

    public get bBusy(): boolean {

        return this.jobs.size > 0 || this.agents.bChatting;
    }

    public start(): void {

        if (this.bClosing) {
            throw new Problem(409, '工作台已关闭。');
        }

        if (this.bStarted) {
            return;
        }

        recoverPreparations(this.store);
        recoverExecutions(this.store);
        this.watch(this.cli.initialize(this.lifetime));
        this.bStarted = true;
    }

    public async request(
        method: string, path: string, fields: Fields = {}, signal: AbortSignal = this.lifetime
    ): Promise<RuntimeReply> {

        this.requireStarted();
        signal.throwIfAborted();
        let reply: RuntimeReply;

        if (method === 'GET') {
            if (path === '/api/cli') {
                const cancellation = AbortSignal.any([signal, this.lifetime]);
                const refresh = this.cli.refreshHost(cancellation);
                this.watch(refresh);
                await refresh;
                cancellation.throwIfAborted();
            }

            reply = { status: 200, body: this.read(path) };
        } else if (method === 'POST' || method === 'PUT') {
            requireObject(fields);

            if (Buffer.byteLength(JSON.stringify(fields)) > maxBytes) {
                throw new Problem(413, '请求内容过大。');
            }

            const cancellation = AbortSignal.any([signal, this.lifetime]);
            const operation = ChangeFeed.requests.run(this.feed, this.write.bind(this), method, path, fields, cancellation);
            this.watch(operation);
            reply = await operation;
        } else {
            throw new Problem(405, '不支持此请求方法。');
        }

        return reply;
    }

    public subscribe(path: string, listener: EventListener): () => void {

        this.requireStarted();
        const stream = /^\/api\/tasks\/([\w-]+)\/stream$/.exec(path);
        let disconnect = disconnected;

        if (path === '/api/events') {
            disconnect = this.feed.listen(listener);
        } else if (stream) {
            const job = this.jobs.get(stream[1]);

            if (job) {
                disconnect = job.output.listen(listener);
            } else {
                listener('end', {});
            }
        } else {
            throw new Problem(404, '接口不存在。');
        }

        return disconnect;
    }

    public dispose(): Promise<void> {

        if (this.bClosing) {
            return this.shutdown;
        }

        this.bClosing = true;
        this.shutdown = Promise.resolve().then(this.drain.bind(this));
        this.controller.abort();

        return this.shutdown;
    }

    private requireStarted(): void {

        if (this.bClosing) {
            throw new Problem(409, '工作台已关闭。');
        }

        if (!this.bStarted) {
            throw new Problem(409, '工作台尚未启动。');
        }
    }

    private watch(operation: Promise<unknown>): void {

        this.pending.add(operation);
        const remove = this.pending.delete.bind(this.pending, operation);
        void operation.then(remove, remove);
    }

    private async drain(): Promise<void> {

        // 请求可能已返回，作业和成员回复仍需完成取消、保存中断状态并释放进程。
        while (this.pending.size > 0) {
            await Promise.allSettled(this.pending);
        }

        await this.agents.waitForReplies();
        this.feed.finish();
        this.bStarted = false;
    }

    private read(path: string): unknown {

        const task = /^\/api\/tasks\/([\w-]+)$/.exec(path);
        let body: unknown;

        if (path === '/api/execution') {
            body = { bEnabled: true, workflowVersion: 2 };
        } else if (path === '/api/cli') {
            body = this.cli.overview();
        } else if (path === '/api/cli/receipt') {
            body = this.cli.receipt();
        } else if (path === '/api/settings') {
            body = this.store.readSettings();
        } else if (path === '/api/tasks') {
            body = this.store.list();
        } else if (task !== null) {
            body = this.agents.withActivity(this.store.get(task[1]));
        } else {
            throw new Problem(404, '资源不存在。');
        }

        return body;
    }

    private async write(method: string, path: string, fields: Fields, signal: AbortSignal): Promise<RuntimeReply> {

        let body: unknown;
        let status = 200;
        const route = method + ' ' + path;
        const agent = /^POST \/api\/tasks\/([\w-]+)\/agents$/.exec(route);
        const autosave = /^PUT \/api\/drafts\/([\w-]+)$/.exec(route);
        const retry = /^POST \/api\/tasks\/([\w-]+)\/retry$/.exec(route);
        const execution = /^POST \/api\/tasks\/([\w-]+)\/execute$/.exec(route);
        const instruct = /^POST \/api\/tasks\/([\w-]+)\/instruct$/.exec(route);
        const version = /^POST \/api\/tasks\/([\w-]+)\/git$/.exec(route);
        const interrupt = /^POST \/api\/tasks\/([\w-]+)\/interrupt$/.exec(route);
        const edit = /^PUT \/api\/tasks\/([\w-]+)$/.exec(route);
        const note = /^POST \/api\/tasks\/([\w-]+)\/notes$/.exec(route);

        if (route.startsWith('POST /api/project/')) {
            body = await this.projectAction(path, fields, signal);
        } else if (route === 'POST /api/directory') {
            const directory = await selectDirectory(signal);
            body = { directory };
        } else if (route.startsWith('POST /api/cli/')) {
            body = await this.cli.handle(path, fields, signal);
        } else if (route === 'PUT /api/settings') {
            const input = settingsInput(fields);
            let expected;

            if (Object.hasOwn(fields, 'expectedSettings')) {
                expected = settingsInput(fields.expectedSettings);
            }

            const current = this.store.readSettings();

            if (expected !== undefined) {
                const bCompareTimeouts = input.timeouts !== undefined || expected.timeouts !== undefined;
                let bTimeoutConflict = false;

                if (bCompareTimeouts) {
                    bTimeoutConflict = !sameTimeouts(expected.timeouts, current.timeouts);
                }

                if (    !sameReviewSettings(expected, current)
                    ||  bTimeoutConflict) {
                    throw new Problem(409, '设置已更新，请重新打开设置后再保存。');
                }
            }

            const settings = this.store.saveSettings({ ...current, ...input });
            this.feed.settingsChanged();
            body = settings;
        } else if (autosave !== null) {
            const draft = autosaveInput(fields);
            const task = this.store.autosave(autosave[1], draft, readChoices(fields.choices));
            body = this.changedTask(task);
        } else if (route === 'POST /api/tasks') {
            const { id, input } = submission(fields);
            const choices = readChoices(fields.choices);
            let executionPlan;

            if (fields.bExecute === true) {
                if (choices.length === 0) {
                    throw new Problem(400, '执行前请至少选择一个模型。');
                }

                executionPlan = prepareExecution(fields, this.savedRoot, this.store);
                this.cli.assertRoles(choices, Boolean(executionPlan.directory));
            }

            const task = this.store.submit(id, input, choices);
            this.prepare(task, executionPlan);
            status = 201;
            body = this.changedTask(task);
        } else if (agent) {
            body = this.agents.withActivity(await this.agents.handle(agent[1], fields, signal));
        } else if (instruct) {
            const job = this.jobs.get(instruct[1]);
            const { expectedSequence, text } = noteInput(fields);

            if (!(job instanceof TaskExecution)) {
                throw new Problem(409, '任务已停止，无法追加需求。');
            }

            body = this.agents.withActivity(job.instruct(expectedSequence, text));
        } else if (version) {
            body = this.version(version[1], fields);
        } else if (execution !== null) {
            const sequence = expectedSequence(fields.expectedSequence);
            const task = this.store.get(execution[1]);

            if (task.sequence !== sequence) {
                throw new Problem(409, '任务已更新，请刷新后重试。');
            }

            body = this.agents.withActivity(this.execute(task, fields));
        } else if (retry !== null) {
            const sequence = expectedSequence(fields.expectedSequence);
            let choices;

            if (fields.choices !== undefined) {
                choices = readChoices(fields.choices);
            }

            const task = retryPreparation(this.store, retry[1], sequence, choices);
            this.prepare(task);
            body = this.changedTask(task);
        } else if (interrupt !== null) {
            if (fields.confirmed !== true) {
                throw new Problem(400, '请确认中断当前任务。');
            }

            const sequence = expectedSequence(fields.expectedSequence);
            const task = await this.interrupt(interrupt[1], sequence);
            body = this.agents.withActivity(task);
        } else if (edit !== null) {
            body = this.changedTask(this.store.update(edit[1], draftUpdate(fields)));
        } else if (note !== null) {
            body = this.changedTask(this.store.addNote(note[1], noteInput(fields)));
        } else {
            throw new Problem(404, '接口不存在。');
        }

        return { status, body };
    }

    private version(id: string, fields: Fields): unknown {

        let body: unknown;

        const sequence = expectedSequence(fields.expectedSequence);
        const task = this.store.get(id);

        if (sequence !== task.sequence) {
            throw new Problem(409, '任务版本已变化，请刷新后重新检查差异。');
        }

        if (task.status !== 'completed') {
            throw new Problem(409, '任务完成后才能操作 Git。');
        }

        const state = checkpoint(task);

        if (fields.action === 'diff') {
            body = { diff: previewDiff(state, this.savedRoot) };
        } else {
            if (fields.confirmed !== true) {
                throw new Problem(400, '请确认本次 Git 操作。');
            }

            if (fields.action === 'commit') {
                if (typeof fields.message !== 'string') {
                    throw new Problem(400, '请输入提交说明。');
                }

                if (fields.message.length > 200) {
                    throw new Problem(400, '提交说明不能超过 200 个字符。');
                }

                state.commitId = commitChanges(state, this.savedRoot, fields.message);
                state.message = '已创建本地提交 ' + state.commitId;
            } else if (fields.action === 'revert') {
                state.revertId = revertChanges(state, this.savedRoot);
                state.message = '已通过逆向提交回滚本次修改 ' + state.revertId;
            } else {
                throw new Problem(400, '未知的 Git 操作。');
            }

            const messages = [{ role: 'system', text: state.message }];
            body = this.changedTask(this.store.execution(id, sequence, 'completed', state, messages));
        }

        return body;
    }

    private async projectAction(path: string, fields: Fields, signal: AbortSignal): Promise<unknown> {

        let body: unknown;

        const directory = projectDirectory(fields.directory, this.savedRoot);

        if (path === '/api/project/profile') {
            body = readProfile(directory, this.savedRoot);
        } else if (fields.confirmed !== true) {
            throw new Problem(400, '请先确认项目分析或配置保存操作。');
        } else if (path === '/api/project/save') {
            if (typeof fields.expectedRevision !== 'string') {
                throw new Problem(400, '缺少项目配置版本。');
            }

            const saved = saveProfile(directory, this.savedRoot, fields.profile, fields.expectedRevision);
            body = saved;
        } else if (path === '/api/project/analyze') {
            const choices = readChoices(fields.choices);

            if (choices.length !== 1) {
                throw new Problem(400, '项目分析需要指定一位主办模型。');
            }

            const draft = await recommendProfile(directory, this.savedRoot, choices[0], this.cli, signal);
            body = draft;
        } else {
            throw new Problem(404, '未知的项目配置操作。');
        }

        return body;
    }

    private execute(task: TaskSnapshot, command: Record<string, unknown>, prepared?: Execution): TaskSnapshot {

        const { store, cli, feed, savedRoot, lifetime } = this;
        const job = new TaskExecution(task, { store, cli, feed, savedRoot, lifetime }, command, prepared);
        this.jobs.set(task.id, job);
        this.watch(this.track(task.id, job));

        return job.snapshot;
    }

    private prepare(task: TaskSnapshot, prepared?: Execution): void {

        if (task.status === 'preparing') {
            const job = new TaskPreparation(task, this.store, this.cli, this.feed, this.lifetime);
            this.jobs.set(task.id, job);
            this.watch(this.track(task.id, job, prepared));
        }
    }

    private async track(id: string, job: Job, prepared?: Execution): Promise<void> {

        try {
            await job.completion;

            if (job instanceof TaskPreparation) {
                if (prepared !== undefined) {
                    if (job.snapshot.status === 'ready') {
                        if (!this.bClosing) {
                            this.execute(job.snapshot, { action: 'start' }, prepared);
                        }
                    }
                }
            }
        } catch {
            console.warn('无法推进后台任务，请检查存储和项目路径。', id);
        } finally {
            if (this.jobs.get(id) === job) {
                this.jobs.delete(id);
            }

            job.output.finish();
        }
    }

    private async interrupt(id: string, sequence: number): Promise<TaskSnapshot> {

        const task = this.store.get(id);

        if (task.sequence !== sequence) {
            throw new Problem(409, '任务已更新，请刷新后重试。');
        }

        if (    task.status !== 'preparing'
            &&  task.status !== 'running') {
            throw new Problem(409, '当前任务不在运行中。');
        }

        const job = this.jobs.get(id);

        if (!job) {
            throw new Problem(409, '本服务没有此任务正在运行的作业。');
        }

        return job.interrupt(sequence);
    }

    private changedTask(task: TaskSnapshot): TaskSnapshot {

        this.feed.taskChanged(task);

        return this.agents.withActivity(task);
    }
}
