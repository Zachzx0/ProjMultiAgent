import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import Schema from '@deepseek-ai/schemastery';
import { z } from 'zod';
import { ROUTE, TASK_ID, type Command, type Links } from '../shared/protocol';
import { BridgeError, Service, validateRoot } from './service';
import { Feed } from './feed';

export const inject = ['connection', 'storageDomain'];

export const Config = Schema.object({ workbenchRoot: Schema.string().default('') });

interface Settings {
    workbenchRoot: string;
}

const domainSpec = {
    name: 'local_agent_workbench',
    version: 1,
    tables: {
        links: { valueSchema: z.object({ selected: z.string().regex(TASK_ID), ids: z.array(z.string().regex(TASK_ID)) }) }
    }
};

interface LinkTable extends Pick<ReadonlyMap<string, Links>, 'get'> {
    put(key: string, value: Links): Promise<void>;
}

interface Domain {
    table(name: string): LinkTable;

    close(): Promise<void>;
}

interface Route {
    path: string;

    methods: string[];

    requestBody: string;

    fetch(request: Request): Promise<Response>;
}

interface Editor {
    edit(entry: object, change: (current: Settings) => Settings): Promise<void>;
}

interface Host {
    connection: { fetch: { register(route: Route): unknown } };

    storageDomain: { open(spec: typeof domainSpec): Promise<Domain> };

    fiber: { entry?: object };

    get(name: 'configEditor'): unknown;

    effect(setup: () => () => Promise<void>): void;
}

const proxySchema = z.strictObject({
    action: z.enum(['request', 'location', 'configure', 'links', 'select', 'watch']),
    path: z.string().max(1024).optional(),
    method: z.enum(['GET', 'POST', 'PUT']).optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    taskId: z.string().max(36).optional(),
    sessionId: z.string().max(512).optional(),
    cursor: z.object({
        epoch: z.string().max(64),
        revision: z.number().int().nonnegative(),
        preview: z.number().int().nonnegative()
    }).optional()
});

const commandSchema = z.discriminatedUnion('action', [
    proxySchema,
    z.strictObject({ action: z.literal('start') }),
    z.strictObject({
        action: z.literal('restart'),
        data: z.strictObject({ confirmed: z.literal(true) })
    })
]);

const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };

function json(value: unknown, status = 200): Response {

    return Response.json(value, { status, headers });
}

function invalid(): never {

    throw new BridgeError('bridgeInvalid', 400);
}

function changeDirectory(root: string, current: Settings): Settings {

    return { ...current, workbenchRoot: root };
}

class HostBridge {
    private readonly root: string;

    private readonly service: Service;

    private readonly lifetime = new AbortController();

    private readonly feeds = new Map<string, Feed>();

    private writes = Promise.resolve();

    public constructor(private readonly ctx: Host, private readonly domain: Domain, private readonly config: Settings) {

        this.root = config.workbenchRoot || resolve(realpathSync(import.meta.dirname), '../../agent-workbench');
        this.service = new Service(this.root);
    }

    public activate(): () => Promise<void> {

        return this.close.bind(this);
    }

    public async handle(request: Request): Promise<Response> {

        let response: Response;

        try {
            const type = request.headers.get('content-type') ?? '';

            if (request.method !== 'POST') {
                invalid();
            }

            if (type.split(';')[0].trim().toLowerCase() !== 'application/json') {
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
            response = await this.dispatch(parsed.data, signal);
        } catch (error) {
            if (error instanceof BridgeError) {
                response = json({ code: error.code }, error.status);
            } else if (error instanceof SyntaxError) {
                response = json({ code: 'bridgeInvalid' }, 400);
            } else {
                response = json({ code: 'bridgeUnavailable' }, 503);
            }
        }

        return response;
    }

    private async dispatch(command: Command, signal: AbortSignal): Promise<Response> {

        const { action, path = '', sessionId, taskId = '', cursor } = command;
        let result: Response;

        if (action === 'request') {
            // Streams are consumed only by Feed. Never expose Host headers or a caller-selected destination.
            if (path === '/api/events' || path.endsWith('/stream')) {
                invalid();
            }

            const raw = await this.service.call(path, command.method ?? 'GET', signal, command.data);
            result = new Response(raw.body, { status: raw.status, headers });
        } else if (action === 'watch') {
            if (!cursor) {
                invalid();
            }

            if (taskId && !TASK_ID.test(taskId)) {
                invalid();
            }

            result = json(await this.feed(taskId).next(cursor, signal));
        } else if (    action === 'start'
                   ||  action === 'restart') {
            // 窗口关闭后仍要等后台切换完成，避免其他窗口重复启动。
            await this.service.ensureRunning(this.lifetime.signal, action === 'restart');
            result = json({});
        } else if (action === 'location') {
            result = json({ root: this.root, bConfigured: Boolean(this.config.workbenchRoot) });
        } else if (action === 'configure') {
            await this.configure(path);
            result = json({});
        } else {
            if (sessionId === undefined) {
                invalid();
            }

            const key = createHash('sha256').update(this.root.toUpperCase()).update('\0').update(sessionId).digest('hex');

            if (action === 'select') {
                if (!TASK_ID.test(taskId)) {
                    invalid();
                }

                // Serialize overlapping selections from multiple Desktop windows.
                this.writes = this.writes.then(this.select.bind(this, key, taskId), this.select.bind(this, key, taskId));
                await this.writes;
            }

            result = json(this.links(key));
        }

        return result;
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

    private async configure(path: string): Promise<void> {

        const editor = this.ctx.get('configEditor') as Editor;
        const entry = this.ctx.fiber.entry;

        if (!entry) {
            throw new BridgeError('bridgeReadOnly');
        }

        if (!editor) {
            throw new BridgeError('bridgeReadOnly');
        }

        let root = '';

        if (path) {
            try {
                root = validateRoot(path);
            } catch {
                throw new BridgeError('bridgeDirectory', 400);
            }
        }

        await editor.edit(entry, changeDirectory.bind(null, root));
    }

    private feed(taskId: string): Feed {

        let feed = this.feeds.get(taskId);

        if (!feed) {
            feed = new Feed(this.service, taskId, this.feeds.delete.bind(this.feeds, taskId));
            this.feeds.set(taskId, feed);
        }

        return feed;
    }

    private async close(): Promise<void> {

        this.lifetime.abort();

        for (const feed of this.feeds.values()) {
            feed.close();
        }

        try {
            await this.writes;
        } finally {
            await this.domain.close();
        }
    }
}

export async function apply(ctx: Host, config: Settings = { workbenchRoot: '' }): Promise<void> {

    const domain = await ctx.storageDomain.open(domainSpec);
    const bridge = new HostBridge(ctx, domain, config);
    ctx.effect(bridge.activate.bind(bridge));

    // Connection owns route disposal and only admits authenticated owner peers.
    ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: bridge.handle.bind(bridge)
    });
}
