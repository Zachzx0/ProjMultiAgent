import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { bridgePath } from './bridge.js';
import { streamEvents } from './events.js';
import { readFields } from './input.js';
import { Problem } from './problem.js';
import { WorkbenchRuntime } from './runtime.js';
import { serveWeb } from './static.js';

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
    private activeWrites = 0;

    private bRestarting = false;

    public constructor(
        private readonly runtime: WorkbenchRuntime,
        private readonly webRoot: string,
        private readonly token: string,
        private readonly restart?: () => void
    ) {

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
                    const controller = new AbortController();
                    response.once('close', controller.abort.bind(controller));
                    const fields = await readFields(request);
                    const reply = await this.runtime.request(request.method, path, fields, controller.signal);
                    sendJson(response, reply.status, reply.body);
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
            ||  this.runtime.bBusy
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

        if (path === '/api/events' || /^\/api\/tasks\/[\w-]+\/stream$/.test(path)) {
            streamEvents(response, this.runtime.subscribe.bind(this.runtime, path));
        } else if (path.startsWith('/api/')) {
            const reply = await this.runtime.request('GET', path);
            sendJson(response, reply.status, reply.body);
        } else {
            await serveWeb(this.webRoot, path, response);
        }
    }
}

export function createWorkbenchServer(savedRoot: string, webRoot: string, token = '', restart?: () => void): Server {

    const runtime = new WorkbenchRuntime(savedRoot);
    const api = new WorkbenchApi(runtime, webRoot, token, restart);
    const server = createServer({ requestTimeout: 30000 }, api.handle.bind(api));
    server.once('close', runtime.dispose.bind(runtime));
    server.once('listening', runtime.start.bind(runtime));

    return server;
}
