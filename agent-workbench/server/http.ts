import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { TaskSnapshot } from '../shared/contracts.js';
import { ChangeFeed } from './events.js';
import { draftInput, draftUpdate, noteInput, readFields, settingsInput } from './input.js';
import { Problem } from './problem.js';
import { serveWeb } from './static.js';
import { WorkbenchStore } from './store.js';
import { CliService } from './cli/service.js';

function checkLocalRequest(request: IncomingMessage): void {

    const host = new URL(`http://127.0.0.1:${request.socket.localPort}`).host;

    if (request.headers.host !== host) {
        throw new Problem(403, '仅允许访问本机工作台。');
    }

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

function sendJson(response: ServerResponse, status: number, body: unknown): void {

    const json = JSON.stringify(body);
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(json);
}

class WorkbenchApi {
    private readonly feed = new ChangeFeed();

    public constructor(
        private readonly store: WorkbenchStore,
        private readonly webRoot: string,
        private readonly cli: CliService
    ) {

    }

    public async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {

        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Referrer-Policy', 'same-origin');
        response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");

        try {
            checkLocalRequest(request);
            const path = (request.url ?? '').split('?', 1)[0];

            if (request.method === 'GET') {
                await this.read(path, response);
            } else if (request.method === 'POST' || request.method === 'PUT') {
                await this.write(path, request, response);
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

    private async read(path: string, response: ServerResponse): Promise<void> {

        const task = /^\/api\/tasks\/([\w-]+)$/.exec(path);

        if (path === '/api/events') {
            this.feed.subscribe(response);
        } else if (path === '/api/cli') {
            sendJson(response, 200, this.cli.overview());
        } else if (path === '/api/cli/receipt') {
            sendJson(response, 200, this.cli.receipt());
        } else if (path === '/api/settings') {
            sendJson(response, 200, this.store.readSettings());
        } else if (path === '/api/tasks') {
            sendJson(response, 200, this.store.list());
        } else if (task !== null) {
            sendJson(response, 200, this.store.get(task[1]));
        } else {
            await serveWeb(this.webRoot, path, response);
        }
    }

    private async write(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {

        const fields = await readFields(request);
        const route = request.method + ' ' + path;
        const edit = /^PUT \/api\/tasks\/([\w-]+)$/.exec(route);
        const note = /^POST \/api\/tasks\/([\w-]+)\/notes$/.exec(route);
        const controller = new AbortController();
        response.once('close', controller.abort.bind(controller));

        if (route.startsWith('POST /api/cli/')) {
            const result = await this.cli.handle(path, fields, controller.signal);
            sendJson(response, 200, result);
        } else if (route === 'PUT /api/settings') {
            const input = settingsInput(fields);

            if (Object.hasOwn(fields, 'expectedSettings')) {
                const expected = settingsInput(fields.expectedSettings);
                const current = this.store.readSettings();

                if (    expected.planReviewLimit !== current.planReviewLimit
                    ||  expected.codeReviewLimit !== current.codeReviewLimit) {
                    throw new Problem(409, '设置已更新，请重新打开设置后再保存。');
                }
            }

            const settings = this.store.saveSettings(input);
            this.feed.settingsChanged();
            sendJson(response, 200, settings);
        } else if (route === 'POST /api/tasks') {
            const draft = draftInput(fields);
            const bindings = await this.cli.bindings(fields.choices, controller.signal);
            controller.signal.throwIfAborted();
            this.sendTask(response, 201, this.store.create(draft, bindings));
        } else if (edit !== null) {
            this.sendTask(response, 200, this.store.update(edit[1], draftUpdate(fields)));
        } else if (note !== null) {
            this.sendTask(response, 200, this.store.addNote(note[1], noteInput(fields)));
        } else {
            throw new Problem(404, '接口不存在。');
        }
    }

    private sendTask(response: ServerResponse, status: number, task: TaskSnapshot): void {

        this.feed.taskChanged(task);
        sendJson(response, status, task);
    }
}

export function createWorkbenchServer(savedRoot: string, webRoot: string): Server {

    const store = new WorkbenchStore(savedRoot);
    const cli = new CliService(savedRoot);
    const api = new WorkbenchApi(store, webRoot, cli);
    const server = createServer({ requestTimeout: 30000 }, api.handle.bind(api));
    const startup = new AbortController();
    server.once('close', startup.abort.bind(startup));
    server.once('listening', cli.initialize.bind(cli, startup.signal));

    return server;
}
