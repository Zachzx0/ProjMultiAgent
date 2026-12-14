import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBytes = 16 * 1024 * 1024;

function requireEvidence(bValid: boolean): asserts bValid {

    if (!bValid) {
        throw new Error('Antigravity 会话记录无法核实');
    }
}

async function readTranscript(sessionId: string, start: number): Promise<string> {

    requireEvidence(sessionPattern.test(sessionId));
    const home = process.env.USERPROFILE ?? '';
    requireEvidence(isAbsolute(home));
    let directory = resolve(home);

    for (const part of ['', '.gemini', 'antigravity-cli', 'brain', sessionId, '.system_generated', 'logs']) {
        directory = join(directory, part);
        const entry = await lstat(directory);
        requireEvidence(entry.isDirectory());
    }

    const path = join(directory, 'transcript.jsonl');
    const entry = await lstat(path);
    requireEvidence(entry.isFile());
    requireEvidence(entry.nlink === 1);
    requireEvidence(entry.size <= maxBytes);
    requireEvidence(entry.mtimeMs >= start);

    await using file = await open(path, 'r');
    const opened = await file.stat();
    requireEvidence(opened.dev === entry.dev);
    requireEvidence(opened.ino === entry.ino);
    const bytes = Buffer.alloc(entry.size + 1);
    const { bytesRead } = await file.read(bytes);
    requireEvidence(bytesRead === entry.size);
    requireEvidence((await file.stat()).mtimeMs === entry.mtimeMs);

    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
}

function responseModel(event: Record<string, unknown>, text: string): string {

    requireEvidence(event.source === 'MODEL');
    requireEvidence(event.type === 'PLANNER_RESPONSE');
    requireEvidence(event.status === 'DONE');
    requireEvidence(event.truncated_fields === undefined);
    requireEvidence(typeof event.content === 'string');
    requireEvidence(event.content.trim() === text);
    requireEvidence(typeof event.model === 'string');
    requireEvidence(/^[a-z0-9_][a-z0-9._:+-]{0,159}$/i.test(event.model));

    return event.model;
}

function currentModel(log: string, start: number, text: string): string {

    requireEvidence(log.endsWith('\n'));
    const lines = log.slice(0, -1).split('\n');
    const finished = Date.now();
    let previous = 0;
    let bStarted = false;
    let model = '';

    for (const [index, line] of lines.entries()) {
        const event: Record<string, unknown> = JSON.parse(line);
        requireEvidence(event.step_index === index);
        requireEvidence(typeof event.created_at === 'string');
        const time = Date.parse(event.created_at);
        requireEvidence(time >= previous);
        requireEvidence(time <= finished);
        previous = time;

        // agy 的 created_at 只记录到秒，文件修改时间另按毫秒核对。
        if (time < Math.floor(start / 1000) * 1000) {
            continue;
        }

        if (!bStarted) {
            requireEvidence(event.source === 'USER_EXPLICIT');
            requireEvidence(event.type === 'USER_INPUT');
            requireEvidence(event.status === 'DONE');
            bStarted = true;
        } else {
            requireEvidence(index === lines.length - 1);
            model = responseModel(event, text);
        }
    }

    return model;
}

export async function antigravityModel(sessionId: string, start: number, text: string): Promise<string> {

    let model = '';

    try {
        requireEvidence(Number.isSafeInteger(start));
        requireEvidence(start > 0);
        const reply = text.trim();
        requireEvidence(reply.length > 0);
        const log = await readTranscript(sessionId, start);
        model = currentModel(log, start, reply);
    } catch {
        // 不把解析错误里的正文带入诊断，也不以请求参数代替实际回复记录。
        model = '';
    }

    return model;
}
