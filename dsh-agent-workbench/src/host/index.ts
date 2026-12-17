import { createHash } from 'node:crypto';
import { join } from 'node:path';
import Schema from '@deepseek-ai/schemastery';
import { z } from 'zod';
import { WorkbenchRuntime } from '../../../agent-workbench/server/runtime';
import { Problem } from '../../../agent-workbench/server/problem';
import { processes, type SubprocessService } from '../../../agent-workbench/server/cli/managed';
import { ROUTE, TASK_ID, type Links } from '../shared/protocol';
import { conversation, type Sessions } from './conversation';
import { TeamBoard, type TeamServices } from './team';
import { Feed } from './feed';
import { Library } from './library';
import { MemoryBridge, validateMemoryRoot } from './memory';
import { createHostCliFactory } from './models';

export const inject = ['connection', 'storageDomain'];

// Keep accepting the old setting on upgrade. It never starts an external service.
export const Config = Schema.object({ workbenchRoot: Schema.string().default('') });

const domainSpec = {
    name: 'local_agent_workbench',
    version: 1,
    tables: {
        links: { valueSchema: z.object({ selected: z.string().regex(TASK_ID), ids: z.array(z.string().regex(TASK_ID)) }) },
        preferences: { valueSchema: z.string() },
        shares: { valueSchema: z.object({ id: z.string(), revision: z.number().int() }) }
    }
};

interface Table<T> extends Pick<ReadonlyMap<string, T>, 'get'> {
    put(key: string, value: T): Promise<void>;
}

interface Domain {
    table(name: 'links'): Table<Links>;

    table(name: 'shares'): Table<{ id: string; revision: number }>;

    table(name: 'preferences'): Table<string>;

    close(): Promise<void>;
}

interface Route {
    path: string;

    methods: string[];

    requestBody: string;

    fetch(request: Request): Promise<Response>;
}

interface Services extends TeamServices {
    sessions?: Sessions;

    subprocess?: SubprocessService;
}

interface Host {
    connection: { fetch: { register(route: Route): unknown } };

    storageDomain: { open(spec: typeof domainSpec): Promise<Domain> };

    get<K extends keyof Services>(name: K): Services[K];

    effect(setup: () => () => Promise<void>): void;
}

// DSH 0.3 的 Windows 作业只隐藏窗口，仍可能触发系统终端。保留作业归属和宿主的环境过滤。
function spawnWithoutConsole(service: SubprocessService, spec: Parameters<SubprocessService['spawn']>[0]) {

    const launcher = join(import.meta.dirname, 'WorkbenchCli.exe');

    return service.spawn({ ...spec, argv: [launcher, ...spec.argv] });
}

function workbenchProcesses(ctx: Host): Partial<SubprocessService> {

    const service = ctx.get('subprocess');
    let provider: Partial<SubprocessService> = service ?? {};

    if (process.platform === 'win32') {
        if (service) {
            provider = { spawn: spawnWithoutConsole.bind(null, service) };
        }
    }

    return provider;
}

const session = z.string().max(512);
const task = z.string().regex(TASK_ID);
const directory = z.string().max(2048);
const confirmation = z.strictObject({ confirmed: z.literal(true) });
const commandSchema = z.discriminatedUnion('action', [
    z.strictObject({
        action: z.literal('request'),
        path: z.string().regex(/^\/api\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+){0,2}$/),
        method: z.enum(['GET', 'POST', 'PUT']).default('GET'),
        data: z.record(z.string(), z.unknown()).default({})
    }),
    z.strictObject({
        action: z.literal('watch'),
        taskId: z.string().regex(TASK_ID).or(z.literal('')).default(''),
        cursor: z.strictObject({
            epoch: z.string().max(64),
            revision: z.number().int().nonnegative(),
            preview: z.number().int().nonnegative()
        })
    }),
    z.strictObject({ action: z.literal('links'), sessionId: session }),
    z.strictObject({ action: z.literal('select'), sessionId: session, taskId: task }),
    z.strictObject({ action: z.literal('share'), sessionId: session.min(1), taskId: task, data: confirmation }),
    z.strictObject({ action: z.literal('chat'), sessionId: session.min(1) }),
    z.strictObject({ action: z.literal('import'), path: directory.min(1), data: confirmation }),
    z.strictObject({ action: z.literal('memoryLocation') }),
    z.strictObject({ action: z.literal('memoryConfig'), path: directory, data: confirmation }),
    z.strictObject({
        action: z.literal('memorySearch'),
        data: z.strictObject({ query: z.string().max(2000), directory })
    }),
    z.strictObject({
        action: z.literal('memorySave'),
        data: z.strictObject({ content: z.string().trim().min(1).max(16000), directory, confirmed: z.literal(true) })
    })
]);

const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };

function json(value: unknown, status = 200): Response {

    return Response.json(value, { status, headers });
}

function invalid(): never {

    throw new Problem(400, '无效的工作台请求。');
}

function linkKey(root: string, sessionId: string): string {

    return createHash('sha256').update(root.toUpperCase()).update('\0').update(sessionId).digest('hex');
}

class Workspace {
    private readonly lifetime = new AbortController();

    private readonly feeds = new Map<string, Feed>();

    private readonly pending = new Set<Promise<Response>>();

    private readonly runtime: WorkbenchRuntime;

    private readonly board: TeamBoard;

    private writes = Promise.resolve();

    private bImporting = false;

    private bImported = false;

    private activeWrites = 0;

    private bClosing = false;

    private shutdown = Promise.resolve();

    public constructor(
        private readonly ctx: Host, private readonly domain: Domain, private readonly library: Library
    ) {

        this.runtime = new WorkbenchRuntime(library.saved, createHostCliFactory(ctx));
        this.board = new TeamBoard(ctx, this.runtime, domain.table('shares'), this.lifetime.signal);
    }

    public activate(): () => Promise<void> {

        this.runtime.start();

        return this.close.bind(this);
    }

    public async handle(request: Request): Promise<Response> {

        let response: Response;

        try {
            const type = request.headers.get('content-type') ?? '';

            if (request.method !== 'POST' || type.split(';')[0].trim().toLowerCase() !== 'application/json') {
                invalid();
            }

            const text = await request.text();

            if (Buffer.byteLength(text) > 328 * 1024) {
                invalid();
            }

            const parsed = commandSchema.safeParse(JSON.parse(text));

            if (!parsed.success) {
                invalid();
            }

            const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
            signal.throwIfAborted();
            const operation = processes.run(workbenchProcesses(this.ctx), this.dispatch.bind(this), parsed.data, signal);
            this.pending.add(operation);

            try {
                response = await operation;
            } finally {
                this.pending.delete(operation);
            }
        } catch (error) {
            if (error instanceof Problem) {
                response = json({ message: error.message }, error.status);
            } else if (error instanceof SyntaxError) {
                response = json({ code: 'bridgeInvalid' }, 400);
            } else {
                response = json({ code: 'bridgeUnavailable' }, 503);
            }
        }

        return response;
    }

    private async dispatch(command: z.infer<typeof commandSchema>, signal: AbortSignal): Promise<Response> {

        let result: Response;
        const preferences = this.domain.table('preferences');

        if (command.action === 'request') {
            const { method, path, data } = command;
            const bWrite = method !== 'GET';

            if (path === '/api/events' || path === '/api/service/restart' || path.endsWith('/stream')) {
                invalid();
            }

            if (bWrite && (this.bImporting || this.bImported)) {
                throw new Problem(409, '已锁定旧版导入。请在导入完成后重载插件。');
            }

            if (method === 'GET' && path === '/api/health') {
                result = json({ version: 2 });
            } else {
                this.activeWrites += Number(bWrite);

                try {
                    const reply = await this.runtime.request(method, path, data, signal);
                    result = json(reply.body, reply.status);
                } finally {
                    this.activeWrites -= Number(bWrite);
                }
            }
        } else if (command.action === 'watch') {
            result = json(await this.feed(command.taskId).next(command.cursor, signal));
        } else if (command.action === 'import') {
            result = json(await this.importTasks(command.path, signal));
        } else if (command.action === 'chat') {
            result = json(await conversation(command.sessionId, this.ctx.get('sessions')));
        } else if (command.action === 'memoryConfig') {
            const root = validateMemoryRoot(command.path);
            await preferences.put('memory', root);
            result = json({ root });
        } else if (command.action === 'memoryLocation') {
            result = json({ root: preferences.get('memory') ?? '' });
        } else if (command.action === 'memorySearch' || command.action === 'memorySave') {
            const memory = new MemoryBridge(preferences.get('memory') ?? '');
            result = json(await memory.invoke(command.action, command.data, signal));
        } else {
            const key = linkKey(this.library.legacyRoot, command.sessionId);

            if (command.action === 'select') {
                const write = this.select.bind(this, key, command.taskId);
                this.writes = this.writes.then(write, write);
                await this.writes;
            }

            const links = this.links(key);

            if (command.action === 'share') {
                if (!links.ids.includes(command.taskId)) {
                    throw new Problem(409, '请先将该任务关联到当前会话。');
                }

                result = json(await this.board.share(command.sessionId, command.taskId));
            } else {
                this.board.restore(command.sessionId, links.ids);
                result = json(links);
            }
        }

        return result;
    }

    private async importTasks(path: string, signal: AbortSignal): Promise<{ count: number }> {

        if (this.bImported || this.bImporting || this.runtime.bBusy || this.activeWrites > 0) {
            throw new Problem(409, '请先结束正在进行的操作，导入完成后需重载插件。');
        }

        this.bImporting = true;
        let count: number;

        try {
            count = await this.library.importSaved(path, signal);
            this.bImported = true;
        } finally {
            this.bImporting = false;
        }

        return { count };
    }

    private links(key: string): Links {

        return this.domain.table('links').get(key) ?? { selected: '', ids: [] };
    }

    private async select(key: string, taskId: string): Promise<void> {

        const links = this.links(key);

        if (links.selected !== taskId) {
            const ids = [...new Set([...links.ids, taskId])];
            await this.domain.table('links').put(key, { selected: taskId, ids });
        }
    }

    private feed(taskId: string): Feed {

        let feed = this.feeds.get(taskId);

        if (!feed) {
            feed = new Feed(this.runtime, taskId, this.feeds.delete.bind(this.feeds, taskId));
            this.feeds.set(taskId, feed);
        }

        return feed;
    }

    public close(): Promise<void> {

        if (this.bClosing) {
            return this.shutdown;
        }

        this.bClosing = true;
        this.shutdown = this.drain();

        return this.shutdown;
    }

    private async drain(): Promise<void> {

        this.lifetime.abort();

        for (const feed of this.feeds.values()) {
            feed.close();
        }

        try {
            await Promise.allSettled([this.board.close(), this.runtime.dispose(), ...this.pending]);
            await this.domain.close();
        } finally {
            this.library.close();
        }
    }
}

export async function apply(ctx: Host): Promise<void> {

    const domain = await ctx.storageDomain.open(domainSpec);
    let library;
    let workspace;

    try {
        library = new Library();
        workspace = new Workspace(ctx, domain, library);
        processes.run(workbenchProcesses(ctx), ctx.effect.bind(ctx), workspace.activate.bind(workspace));

        // DSH owns the route and admits authenticated owners only.
        ctx.connection.fetch.register({
            path: ROUTE, methods: ['POST'], requestBody: 'buffered', fetch: workspace.handle.bind(workspace)
        });
    } catch (error) {
        if (workspace) {
            await workspace.close();
        } else {
            if (library) {
                library.close();
            }

            await domain.close();
        }

        throw error;
    }
}
