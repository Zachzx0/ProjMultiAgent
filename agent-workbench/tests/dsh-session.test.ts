import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { constants, zstdCompressSync } from 'node:zlib';
import { dshSessionModel } from '../server/cli/dsh-session.js';

const sessionId = 'session-test';
const cwd = process.platform === 'win32' ? 'D:\\work\\测' : '/work/测';
const key = process.platform === 'win32' ? '--D-work-~6D4B--' : '--work-~6D4B--';
const previousHome = process.env.DSH_HOME;
const started = Date.now() - 100;
const route = { provider: 'provider', model: 'model' };
const header = {
    type: 'session', version: 4, id: sessionId, cwd, createdAt: started - 10, delegationDepth: 0, isSeeded: false
};
let home: string;
let directory: string;
let file: string;

beforeEach(async function createSession(): Promise<void> {

    home = await mkdtemp(join(tmpdir(), 'workbench-dsh-'));
    process.env.DSH_HOME = home;
    directory = join(home, 'sessions', key, sessionId);
    file = join(directory, 'session.v4.jsonl');
    await mkdir(directory, { recursive: true });
});

afterEach(async function removeSession(): Promise<void> {

    if (previousHome === undefined) {
        delete process.env.DSH_HOME;
    } else {
        process.env.DSH_HOME = previousHome;
    }

    await rm(home, { recursive: true, force: true });
});

function row(type: string, seq: number, data: object, time = started): string {

    return JSON.stringify({ type, seq, time, data }) + '\n';
}

function reply(source: object, step = 1, turn = 2): object {

    const message = { role: 'assistant', source, content: [{ type: 'text', text: 'claimed-model' }] };

    return { turn, step, message };
}

function events(...messages: object[]): string {

    const turn = 2;
    let log = row('turn/start', 0, { turn: 1 }, started - 5);
    log += row('assistant/message', 1, reply({ kind: 'model', provider: 'old', model: 'old' }, 1, 1), started - 4);
    log += row('turn/end', 2, { turn: 1, reason: { kind: 'completed' } }, started - 3);
    log += row('turn/start', 3, { turn });
    log += row('request/header', 4, { header: { config: route } });
    let seq = 5;

    for (const message of messages) {
        log += row('assistant/message', seq, message);
        seq += 1;
    }

    return log + row('turn/end', seq, { turn, reason: { kind: 'completed' } });
}

const source = { kind: 'model', ...route };
const firstLine = JSON.stringify(header) + '\n';
const validLog = firstLine + events(reply(source));

async function expectFailure(id = sessionId, start = started): Promise<void> {

    await assert.rejects(dshSessionModel(cwd, id, start), /^Error: CLI /);
}

test('DSH uses only the model source of the new completed turn when resuming', async function resumeSession() {

    await writeFile(file, validLog);
    assert.deepEqual(await dshSessionModel(cwd, sessionId, started), route);
    await expectFailure(sessionId, started + 1);
    await expectFailure('../session-test');
});

test('DSH decodes separate zstd frames and refuses a missing checksum byte', async function compressedSession() {

    const options = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
    const frames = Buffer.concat([zstdCompressSync(firstLine, options), zstdCompressSync(events(reply(source)), options)]);
    await writeFile(file + '.zstd', frames);
    assert.deepEqual(await dshSessionModel(cwd, sessionId, started), route);

    await writeFile(file + '.zstd', frames.subarray(0, -1));
    await expectFailure();
});

test('DSH refuses unrelated, conflicting and unfinished session records', async function rejectRecords() {

    const invalidLogs = [
        validLog.replace(sessionId, 'session-other'),
        validLog.replace('work', 'other'),
        validLog.replace('"turn":2,"reason":{"kind":"completed"}', '"turn":2,"reason":{"kind":"aborted"}'),
        validLog + row('turn/start', 7, { turn: 3 }),
        firstLine + events(),
        firstLine + events(reply({})),
        firstLine + events(reply(source, 1, 1)),
        firstLine + events(reply(source), reply({ ...source, provider: 'other' }, 2)),
        firstLine + events(reply(source), reply({ ...source, model: 'other' }, 2)),
        firstLine + events(reply({ ...source, replayState: { response: { model: 'other' } } })),
        firstLine + events({ ...reply(source), interrupted: true })
    ];

    for (const log of invalidLogs) {
        await writeFile(file, log);
        await expectFailure();
    }
});

test('DSH rejects missing, ambiguous and oversized logs', async function rejectFiles() {

    await expectFailure();
    await writeFile(file, Buffer.alloc(16 * 1024 * 1024 + 1));
    await expectFailure();
    await writeFile(file, validLog);
    await writeFile(file + '.zstd', zstdCompressSync(validLog));
    await expectFailure();
});

test('DSH refuses hard links and linked session directories', async function rejectLinks() {

    const target = join(home, 'fixture');
    await writeFile(target, validLog);
    await link(target, file);
    await expectFailure();

    await rm(directory, { recursive: true });
    const linkedDirectory = join(home, 'linked');
    await mkdir(linkedDirectory);
    await writeFile(join(linkedDirectory, 'session.v4.jsonl'), validLog);
    await symlink(linkedDirectory, directory, 'junction');
    await expectFailure();
});
