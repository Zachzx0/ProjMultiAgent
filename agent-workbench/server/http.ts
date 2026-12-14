import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AgentActions } from './agents.js';
import { bridgePath } from './bridge.js';
import type { Execution, TaskSnapshot } from '../shared/contracts.js';
import { sameTimeouts } from '../shared/timeouts.js';
import { ChangeFeed } from './events.js';
import { selectDirectory } from './directory.js';
import { prepareExecution, recoverExecutions, TaskExecution, type Job } from './execution.js';
import { autosaveInput, draftUpdate, expectedSequence, noteInput, readFields, settingsInput, submission } from './input.js';
import { Problem } from './problem.js';
import { recoverPreparations, retryPreparation, TaskPreparation } from './preparation.js';
import { serveWeb } from './static.js';
import { WorkbenchStore } from './store.js';
import { CliService, readChoices } from './cli/service.js';
import { checkpoint } from './workflow.js';
import { commitChanges, previewDiff, revertChanges } from './versioning.js';
import { projectDirectory } from './project.js';
import { readProfile, saveProfile } from './profiles.js';
import { recommendProfile } from './advisor.js';

function checkWebOrigin(request: IncomingMessage, host: string): void {

    const origin = request.headers.origin;

    if (origin === undefined) {

        if (request.method !== 'GET') {
            throw new Problem(403, '请从本机工作台访问。');
        }
    } else if (origin !== 'http://' + host) {
        throw new Problem(403, '请从本机工作台访问。');
    }

    if (request.headers['sec-fetch-site'] === 'cross-site') {
        throw new Problem(403, '禁止跨站访问。');
    }
}

function localPath(request: IncomingMessage, token: string): string {

    const host = new URL(`http://127.0.0.1:${request.socket.localPort}`).host;

    if (request.headers.host !== host) {
        throw new Problem(403, '仅允许访问本机工作台。');
    }

    const url = request.url ?? '';
    let path: string;

    if (url.startsWith('/bridge/')) {
        path = bridgePath(request, url, token);
    } else {
        checkWebOrigin(request, host);
        path = url.split('?', 1)[0];
    }

    return path;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {

    const json = JSON.stringify(body);
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(json);
}

class WorkbenchApi {
    private readonly feed = new ChangeFeed();

    private readonly jobs = new Map<string, Job>();

    private readonly agents: AgentActions;

    private activeWrites = 0;

    private bRestarting = false;

    public constructor(
        private readonly store: WorkbenchStore,
        private readonly webRoot: string,
        private readonly savedRoot: string,
        private readonly cli: CliService,
        private readonly lifetime: AbortSignal,
        private readonly token: string,
        private readonly restart?: () => void
    ) {

        this.agents = new AgentActions(store, cli, savedRoot, this.jobs, this.feed, lifetime);
    }

    public async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {

        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Referrer-Policy', 'same-origin');
        response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");

        try {
            const path = localPath(request, this.token);

            if (this.bRestarting) {
                throw new Problem(409, '本地服务正在重启，请稍后重连。');
            }

            if (path === '/bridge/v1/api/health') {
                sendJson(response, 200, { version: 1 });
            } else if (path === '/bridge/v1/api/service/restart') {
                await this.requestRestart(request, response);
            } else if (request.method === 'GET') {
                await this.read(path, response);
            } else if (request.method === 'POST' || request.method === 'PUT') {
                this.activeWrites += 1;

                try {
                    await ChangeFeed.requests.run(this.feed, this.write.bind(this), path, request, response);
                } finally {
                    this.activeWrites -= 1;
                }
            } else {
                throw new Problem(405, '不支持此请求方法。');
            }
        } catch (error) {
            request.resume();

            if (response.destroyed) {
                // An aborted request has no caller left to notify.
            } else if (error instanceof Problem) {
                sendJson(response, error.status, { message: error.message });
            } else {
                sendJson(response, 500, { message: '工作台无法完成请求。' });
            }
        }
    }

    private async requestRestart(request: IncomingMessage, response: ServerResponse): Promise<void> {

        const fields = await readFields(request);

        if (    fields.confirmed !== true
            ||  Object.keys(fields).length !== 1) {
            throw new Problem(400, '请确认重启本地服务。');
        }

        if (!this.restart) {
            throw new Problem(501, '当前托盘不支持重启，请更新托盘程序。');
        }

        // 读完请求体后再检查所有窗口的作业及尚未完成的写请求，随后同步阻止新请求。
        if (    this.bRestarting
            ||  this.jobs.size > 0
            ||  this.agents.bChatting
            ||  this.activeWrites > 0) {
            throw new Problem(409, '工作台仍有任务或操作进行中，请完成后再重启。');
        }

        if (!response.destroyed) {
            this.bRestarting = true;
            response.once('close', this.afterRestartReply.bind(this, response));
            response.setHeader('Connection', 'close');
            sendJson(response, 202, { restarting: true });
        }
    }

    private afterRestartReply(response: ServerResponse): void {

        if (response.writableFinished) {
            if (this.restart) {
                this.restart();
            }
        } else {
            this.bRestarting = false;
        }
    }

    private async read(path: string, response: ServerResponse): Promise<void> {

        const task = /^\/api\/tasks\/([\w-]+)$/.exec(path);
        const stream = /^\/api\/tasks\/([\w-]+)\/stream$/.exec(path);

        if (path === '/api/events') {
            this.feed.subscribe(response);
        } else if (stream) {
            const job = this.jobs.get(stream[1]);

            if (job) {
                job.output.subscribe(response);
            } else {
                response.writeHead(204);
                response.end();
            }
        } else if (path === '/api/execution') {
            sendJson(response, 200, { bEnabled: true, workflowVersion: 2 });
        } else if (path === '/api/cli') {
            sendJson(response, 200, this.cli.overview());
        } else if (path === '/api/cli/receipt') {
            sendJson(response, 200, this.cli.receipt());
        } else if (path === '/api/settings') {
            sendJson(response, 200, this.store.readSettings());
        } else if (path === '/api/tasks') {
            sendJson(response, 200, this.store.list());
        } else if (task !== null) {
            this.replyTask(response, 200, this.store.get(task[1]));
        } else {
            await serveWeb(this.webRoot, path, response);
        }
    }

    private async write(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {

        const fields = await readFields(request);
        const route = request.method + ' ' + path;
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
            await this.projectAction(path, fields, response);
        } else if (route === 'POST /api/directory') {
            const controller = new AbortController();
            response.once('close', controller.abort.bind(controller));
            const signal = AbortSignal.any([controller.signal, this.lifetime]);
            const directory = await selectDirectory(signal);
            sendJson(response, 200, { directory });
        } else if (route.startsWith('POST /api/cli/')) {
            const controller = new AbortController();
            response.once('close', controller.abort.bind(controller));
            const result = await this.cli.handle(path, fields, controller.signal);
            sendJson(response, 200, result);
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

                if (    expected.planReviewLimit !== current.planReviewLimit
                    ||  expected.codeReviewLimit !== current.codeReviewLimit
                    ||  bTimeoutConflict) {
                    throw new Problem(409, '设置已更新，请重新打开设置后再保存。');
                }
            }

            const settings = this.store.saveSettings({ ...current, ...input });
            this.feed.settingsChanged();
            sendJson(response, 200, settings);
        } else if (autosave !== null) {
            const draft = autosaveInput(fields);
            const task = this.store.autosave(autosave[1], draft, readChoices(fields.choices));
            this.sendTask(response, 200, task);
        } else if (route === 'POST /api/tasks') {
            const { id, input } = submission(fields);
            const choices = readChoices(fields.choices);
            let executionPlan;

            if (fields.bExecute === true) {
                if (choices.length === 0) {
                    throw new Problem(400, '执行前请至少选择一个模型。');
                }

                executionPlan = prepareExecution(fields, this.savedRoot, this.store);
            }

            const task = this.store.submit(id, input, choices);
            this.prepare(task, executionPlan);
            this.sendTask(response, 201, task);
        } else if (agent) {
            const controller = new AbortController();
            response.once('close', controller.abort.bind(controller));
            const signal = AbortSignal.any([controller.signal, this.lifetime]);
            this.replyTask(response, 200, await this.agents.handle(agent[1], fields, signal));
        } else if (instruct) {
            const job = this.jobs.get(instruct[1]);
            const { expectedSequence, text } = noteInput(fields);

            if (!(job instanceof TaskExecution)) {
                throw new Problem(409, '任务已停止，无法追加需求。');
            }

            this.replyTask(response, 200, job.instruct(expectedSequence, text));
        } else if (version) {
            this.version(version[1], fields, response);
        } else if (execution !== null) {
            const sequence = expectedSequence(fields.expectedSequence);
            const task = this.store.get(execution[1]);

            if (task.sequence !== sequence) {
                throw new Problem(409, '任务已更新，请刷新后重试。');
            }

            this.replyTask(response, 200, this.execute(task, fields));
        } else if (retry !== null) {
            const sequence = expectedSequence(fields.expectedSequence);
            let choices;

            if (fields.choices !== undefined) {
                choices = readChoices(fields.choices);
            }

            const task = retryPreparation(this.store, retry[1], sequence, choices);
            this.prepare(task);
            this.sendTask(response, 200, task);
        } else if (interrupt !== null) {
            if (fields.confirmed !== true) {
                throw new Problem(400, '请确认中断当前任务。');
            }

            const sequence = expectedSequence(fields.expectedSequence);
            const task = await this.interrupt(interrupt[1], sequence);
            this.replyTask(response, 200, task);
        } else if (edit !== null) {
            this.sendTask(response, 200, this.store.update(edit[1], draftUpdate(fields)));
        } else if (note !== null) {
            this.sendTask(response, 200, this.store.addNote(note[1], noteInput(fields)));
        } else {
            throw new Problem(404, '接口不存在。');
        }
    }

    private version(id: string, fields: Record<string, unknown>, response: ServerResponse): void {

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
            sendJson(response, 200, { diff: previewDiff(state, this.savedRoot) });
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
            this.sendTask(response, 200, this.store.execution(id, sequence, 'completed', state, messages));
        }
    }

    private async projectAction(path: string, fields: Record<string, unknown>, response: ServerResponse): Promise<void> {

        const directory = projectDirectory(fields.directory, this.savedRoot);

        if (path === '/api/project/profile') {
            sendJson(response, 200, readProfile(directory, this.savedRoot));
        } else if (fields.confirmed !== true) {
            throw new Problem(400, '请先确认项目分析或配置保存操作。');
        } else if (path === '/api/project/save') {
            if (typeof fields.expectedRevision !== 'string') {
                throw new Problem(400, '缺少项目配置版本。');
            }

            const saved = saveProfile(directory, this.savedRoot, fields.profile, fields.expectedRevision);
            sendJson(response, 200, saved);
        } else if (path === '/api/project/analyze') {
            const choices = readChoices(fields.choices);

            if (choices.length !== 1) {
                throw new Problem(400, '项目分析需要指定一位主办模型。');
            }

            const controller = new AbortController();
            response.once('close', controller.abort.bind(controller));
            const signal = AbortSignal.any([controller.signal, this.lifetime]);
            const draft = await recommendProfile(directory, this.savedRoot, choices[0], this.cli, signal);
            sendJson(response, 200, draft);
        } else {
            throw new Problem(404, '未知的项目配置操作。');
        }
    }

    private execute(task: TaskSnapshot, command: Record<string, unknown>, prepared?: Execution): TaskSnapshot {

        const { store, cli, feed, savedRoot, lifetime } = this;
        const job = new TaskExecution(task, { store, cli, feed, savedRoot, lifetime }, command, prepared);
        this.jobs.set(task.id, job);
        void this.track(task.id, job);

        return job.snapshot;
    }

    private prepare(task: TaskSnapshot, prepared?: Execution): void {

        if (task.status === 'preparing') {
            const job = new TaskPreparation(task, this.store, this.cli, this.feed, this.lifetime);
            this.jobs.set(task.id, job);
            void this.track(task.id, job, prepared);
        }
    }

    private async track(id: string, job: Job, prepared?: Execution): Promise<void> {

        try {
            await job.completion;

            if (job instanceof TaskPreparation) {
                if (prepared !== undefined) {
                    if (job.snapshot.status === 'ready') {
                        this.execute(job.snapshot, { action: 'start' }, prepared);
                    }
                }
            }
        } catch {
            console.warn('无法推进后台任务，请检查存储和项目路径。', id);
        } finally {
            job.output.finish();

            if (this.jobs.get(id) === job) {
                this.jobs.delete(id);
            }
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

    private sendTask(response: ServerResponse, status: number, task: TaskSnapshot): void {

        this.feed.taskChanged(task);
        this.replyTask(response, status, task);
    }

    private replyTask(response: ServerResponse, status: number, task: TaskSnapshot): void {

        sendJson(response, status, this.agents.withActivity(task));
    }
}

export function createWorkbenchServer(savedRoot: string, webRoot: string, token = '', restart?: () => void): Server {

    const store = new WorkbenchStore(savedRoot);
    const cli = new CliService(savedRoot, store);
    const lifetime = new AbortController();
    const api = new WorkbenchApi(store, webRoot, savedRoot, cli, lifetime.signal, token, restart);
    const server = createServer({ requestTimeout: 30000 }, api.handle.bind(api));
    server.once('close', lifetime.abort.bind(lifetime));
    server.once('listening', recoverPreparations.bind(null, store));
    server.once('listening', recoverExecutions.bind(null, store));
    server.once('listening', cli.initialize.bind(cli, lifetime.signal));

    return server;
}
