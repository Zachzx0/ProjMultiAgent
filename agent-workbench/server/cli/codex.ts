import { glob, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const codexSessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxTailBytes = 2 * 1024 * 1024;

function rolloutDays(id: string, start: number): Set<string> {

    // Codex UUIDv7 retains the creation day even on a later resume.
    let created = start;

    if (id[14] === '7') {
        created = Number.parseInt(id.slice(0, 13).replace('-', ''), 16);
    }

    const instant = new Date(created);
    const local = new Date(created - instant.getTimezoneOffset() * 60000);

    return new Set([instant.toISOString().slice(0, 10), local.toISOString().slice(0, 10)]);
}

function latestModel(tail: string, start: number): string {

    let model = '';

    for (const line of tail.split('\n').reverse()) {
        if (!line.includes('"turn_context"')) {
            continue;
        }

        const event = JSON.parse(line);

        if (event.type !== 'turn_context') {
            continue;
        }

        if (Date.parse(event.timestamp) >= start) {
            if (typeof event.payload.model === 'string') {
                model = event.payload.model;
            }
        }

        break;
    }

    return model;
}

async function readRollout(path: string, start: number): Promise<string> {

    const handle = await open(path, 'r');
    let model = '';

    try {
        const stat = await handle.stat();

        if (stat.mtimeMs >= start) {
            const buffer = Buffer.alloc(Math.min(stat.size, maxTailBytes));
            const offset = stat.size - buffer.length;
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);

            let tail = buffer.toString('utf8', 0, bytesRead);

            if (offset > 0) {
                tail = tail.slice(tail.indexOf('\n') + 1);
            }

            model = latestModel(tail, start);
        }
    } finally {
        await handle.close();
    }

    return model;
}

export async function codexModel(id: string, start: number): Promise<string> {

    const home = process.env.CODEX_HOME ?? join(homedir(), '.codex');
    let model = '';

    try {
        if (codexSessionId.test(id)) {
            if (isAbsolute(home)) {
                const pattern = 'rollout-????-??-??T??-??-??-' + id + '.jsonl';

                for (const day of rolloutDays(id, start)) {
                    const cwd = join(home, 'sessions', ...day.split('-'));

                    for await (const file of glob(pattern, { cwd, withFileTypes: true })) {
                        if (file.isFile()) {
                            model = await readRollout(join(cwd, file.name), start);
                        }
                    }
                }
            }
        }
    } catch {
        // Missing, stale or unreadable evidence must leave the model unverified.
        model = '';
    }

    return model;
}
