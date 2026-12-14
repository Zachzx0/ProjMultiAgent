import { lstat, open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { constants, zstdDecompressSync } from 'node:zlib';
import { dshSessionId } from './decode.js';

interface ModelRoute {
    provider: string;

    model: string;
}

interface Frame {
    buffer: Buffer;

    engine: { bytesWritten: number };
}

const maxBytes = 16 * 1024 * 1024;
const invalidSession = 'CLI 无法从 DeepSeek Harness 会话日志确认本轮实际模型';

function requireEvidence(bValid: boolean): asserts bValid {

    if (!bValid) {
        throw new Error(invalidSession);
    }
}

function escapeUnit(unit: string): string {

    return '~' + unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
}

function projectKey(cwd: string): string {

    const path = cwd.replace(/[\\/:]+/g, '-').replace(/^-+/, '');
    const slug = path.replace(/[^a-zA-Z0-9._-]/g, escapeUnit) || 'root';

    return '--' + slug.slice(0, 251) + '--';
}

function isSessionLog(name: string): boolean {

    return /^session(?:\.v[1-9]\d*)?\.jsonl(?:\.zstd)?$/.test(name);
}

async function sessionFile(cwd: string, sessionId: string): Promise<string> {

    requireEvidence(dshSessionId.test(sessionId));
    const home = process.env.DSH_HOME || join(homedir(), '.dsh');
    requireEvidence(isAbsolute(home));
    let directory = resolve(home);

    for (const part of ['', 'sessions', projectKey(cwd), sessionId]) {
        directory = join(directory, part);
        const entry = await lstat(directory);
        requireEvidence(entry.isDirectory());
    }

    const names = (await readdir(directory)).filter(isSessionLog);
    requireEvidence(names.length === 1);
    requireEvidence(/^session\.v4\.jsonl(?:\.zstd)?$/.test(names[0]));

    return join(directory, names[0]);
}

async function readLog(path: string): Promise<Buffer> {

    const entry = await lstat(path);
    requireEvidence(entry.isFile());
    requireEvidence(entry.nlink === 1);
    requireEvidence(entry.size <= maxBytes);
    const file = await open(path, 'r');
    let bytes: Buffer;

    try {
        const opened = await file.stat();
        requireEvidence(opened.dev === entry.dev);
        requireEvidence(opened.ino === entry.ino);
        bytes = Buffer.alloc(entry.size + 1);
        const { bytesRead } = await file.read(bytes);
        requireEvidence(bytesRead === entry.size);
    } finally {
        await file.close();
    }

    return bytes;
}

function decompressFrames(bytes: Buffer): Buffer {

    const frames: Buffer[] = [];
    let offset = 0;
    let remaining = maxBytes;

    // Node 每次只解一帧。保留末端额外的一个字节，截断帧若继续消费它就拒绝整份日志。
    while (offset < bytes.length - 1) {
        requireEvidence(frames.length < 4096);
        requireEvidence(remaining > 0);
        const decoded: unknown = zstdDecompressSync(bytes.subarray(offset), {
            info: true,
            params: { [constants.ZSTD_d_windowLogMax]: 24 },
            maxOutputLength: remaining
        });
        const { buffer, engine } = decoded as Frame;
        requireEvidence(engine.bytesWritten > 0);
        offset += engine.bytesWritten;
        requireEvidence(offset < bytes.length);
        remaining -= buffer.length;
        frames.push(buffer);
    }

    return Buffer.concat(frames);
}

function fields(value: unknown): Record<string, unknown> {

    requireEvidence(typeof value === 'object');
    requireEvidence(value !== null);
    requireEvidence(!Array.isArray(value));

    return value as Record<string, unknown>;
}

function assistantRoute(data: Record<string, unknown>): ModelRoute {

    requireEvidence(data.interrupted === undefined);
    const message = fields(data.message);
    requireEvidence(message.role === 'assistant');
    const source = fields(message.source);
    requireEvidence(source.kind === 'model');
    const { provider, model } = source;
    requireEvidence(typeof provider === 'string');
    requireEvidence(typeof model === 'string');
    requireEvidence(/^\S{1,256}$/.test(provider));
    requireEvidence(/^\S{1,256}$/.test(model));

    if (source.replayState !== undefined) {
        const replay = fields(source.replayState);

        if (replay.response !== undefined) {
            const response = fields(replay.response);

            if (response.model !== undefined) {
                requireEvidence(response.model === model);
            }
        }
    }

    return { provider, model };
}

function currentRoute(log: string, cwd: string, sessionId: string, started: number): ModelRoute {

    requireEvidence(log.endsWith('\n'));
    const lines = log.trimEnd().split('\n');
    const header = fields(JSON.parse(lines[0]));
    requireEvidence(header.type === 'session');
    requireEvidence(header.version === 4);
    requireEvidence(header.id === sessionId);
    requireEvidence(header.delegationDepth === 0);
    requireEvidence(typeof header.cwd === 'string');
    requireEvidence(isAbsolute(header.cwd));
    requireEvidence(relative(cwd, header.cwd) === '');

    const finished = Date.now();
    let turn = 0;
    let bStarted = false;
    let bCompleted = false;
    let route: ModelRoute = { provider: '', model: '' };
    let bHasRoute = false;

    for (let index = 1; index < lines.length; index += 1) {
        const event = fields(JSON.parse(lines[index]));
        requireEvidence(event.seq === index - 1);
        requireEvidence(typeof event.time === 'number');
        requireEvidence(Number.isSafeInteger(event.time));
        requireEvidence(event.time <= finished);

        if (event.time < started) {
            requireEvidence(!bStarted);
            continue;
        }

        const data = fields(event.data);

        if (event.type === 'turn/start') {
            requireEvidence(!bStarted);
            requireEvidence(typeof data.turn === 'number');
            requireEvidence(Number.isSafeInteger(data.turn));
            requireEvidence(data.turn > 0);
            turn = data.turn;
            bStarted = true;
        } else if (event.type === 'assistant/message') {
            requireEvidence(bStarted);
            requireEvidence(!bCompleted);
            requireEvidence(data.turn === turn);
            const next = assistantRoute(data);

            if (bHasRoute) {
                requireEvidence(route.provider === next.provider);
                requireEvidence(route.model === next.model);
            }

            route = next;
            bHasRoute = true;
        } else if (event.type === 'turn/end') {
            requireEvidence(bStarted);
            requireEvidence(!bCompleted);
            requireEvidence(data.turn === turn);
            requireEvidence(fields(data.reason).kind === 'completed');
            bCompleted = true;
        }
    }

    requireEvidence(bCompleted);
    requireEvidence(bHasRoute);

    return route;
}

export async function dshSessionModel(cwd: string, sessionId: string, started: number): Promise<ModelRoute> {

    let route: ModelRoute;

    try {
        requireEvidence(Number.isSafeInteger(started));
        const directory = resolve(cwd);
        const path = await sessionFile(directory, sessionId);
        const bytes = await readLog(path);
        let content = bytes.subarray(0, -1);

        if (path.endsWith('.zstd')) {
            content = decompressFrames(bytes);
        }

        const log = new TextDecoder('utf-8', { fatal: true }).decode(content);
        route = currentRoute(log, directory, sessionId, started);
    } catch {
        throw new Error(invalidSession);
    }

    return route;
}
