import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { TaskSnapshot } from '../shared/contracts.js';
import { defaultTimeouts } from '../shared/timeouts.js';
import { createWorkbenchServer } from '../server/http.js';

const draft = { title: '  初稿 ', content: '保留排版\n  第二行' };
const main = resolve(import.meta.dirname, '../server/main.js');

function submit(origin: string, method: string, path: string, data: unknown): Promise<Response> {

    return fetch(origin + path, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
}

async function write(origin: string, method: string, path: string, data: unknown, status: number): Promise<unknown> {

    const response = await submit(origin, method, path, data);

    assert.equal(response.status, status);
    const body = await response.json();

    if (status >= 400) {
        assert.deepEqual(Object.keys(body as object), ['message']);
    }

    return body;
}

async function* readEvents(response: Response): AsyncGenerator<string> {

    assert.ok(response.body);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';

    try {
        for (;;) {
            const chunk = await reader.read();

            if (chunk.done) {
                break;
            }

            pending += decoder.decode(chunk.value, { stream: true });

            const messages = pending.split('\n\n');
            pending = messages.pop() ?? '';

            for (const message of messages) {
                if (!message.startsWith(':')) {
                    yield message;
                }
            }
        }
    } finally {
        await reader.cancel();
    }
}

async function verifyChanges(origin: string): Promise<void> {

    const stream = await fetch(origin + '/api/events');
    assert.match(stream.headers.get('content-type') ?? '', /^text\/event-stream/);
    const events = readEvents(stream);
    assert.equal((await events.next()).value, 'event: ready\ndata: {}');

    const task = await write(origin, 'POST', '/api/tasks', draft, 201) as TaskSnapshot;
    assert.equal(task.title, '初稿');
    assert.equal(task.content, draft.content);

    const path = '/api/tasks/' + task.id;
    const update = { ...draft, title: '更新', expectedSequence: 1 };
    await write(origin, 'PUT', path, update, 200);
    await write(origin, 'PUT', path, update, 409);

    const note = { text: '补充', expectedSequence: 2 };
    const snapshot = await write(origin, 'POST', path + '/notes', note, 200) as TaskSnapshot;
    assert.equal(snapshot.title, '更新');
    assert.equal(snapshot.sequence, 3);
    assert.equal(snapshot.events[2].text, note.text);

    for (let sequence = 1; sequence <= 3; sequence++) {
        assert.equal(snapshot.events[sequence - 1].sequence, sequence);

        const data = JSON.stringify({ id: task.id, sequence });
        assert.equal((await events.next()).value, 'event: change\ndata: ' + data);
    }

    const settings = { planReviewLimit: 1, codeReviewLimit: 20 };
    assert.deepEqual(await write(origin, 'PUT', '/api/settings', settings, 200), settings);
    assert.equal((await events.next()).value, 'event: settings\ndata: {}');
    assert.deepEqual(await (await fetch(origin + '/api/settings')).json(), settings);
    await events.return(undefined);

    const reconnect = readEvents(await fetch(origin + '/api/events'));
    assert.equal((await reconnect.next()).value, 'event: ready\ndata: {}');
    assert.deepEqual(await (await fetch(origin + path)).json(), snapshot);

    const { content, events: history, ...summary } = snapshot;
    assert.deepEqual(await (await fetch(origin + '/api/tasks')).json(), [summary]);

    // Leave the reconnected stream open to exercise tray shutdown with a live client.
}

async function verifySettingsConflict(origin: string): Promise<void> {

    const path = '/api/settings';
    const expectedSettings = { planReviewLimit: 5, codeReviewLimit: 5 };
    await write(origin, 'PUT', path, expectedSettings, 200);

    const plan = { ...expectedSettings, planReviewLimit: 6 };
    const code = { ...expectedSettings, codeReviewLimit: 7 };
    const [first, second] = await Promise.all([
        submit(origin, 'PUT', path, { ...plan, expectedSettings }),
        submit(origin, 'PUT', path, { ...code, expectedSettings })
    ]);

    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const winner = first.ok ? plan : code;
    assert.deepEqual(await (await fetch(origin + path)).json(), winner);

    for (const stale of [{ ...winner, planReviewLimit: 1 }, { ...winner, codeReviewLimit: 1 }]) {
        await write(origin, 'PUT', path, { ...expectedSettings, expectedSettings: stale }, 409);
    }

    for (const invalid of [null, [], false, {}, { ...winner, planReviewLimit: 0 }, { ...winner, codeReviewLimit: '7' }]) {
        await write(origin, 'PUT', path, { ...expectedSettings, expectedSettings: invalid }, 400);
    }

    assert.deepEqual(await (await fetch(origin + path)).json(), winner);
}

async function verifyReviewSettings(origin: string): Promise<void> {

    const path = '/api/settings';
    const limits = { planReviewLimit: 2, codeReviewLimit: 4 };
    const enabled = {
        ...limits, resultReviewLimit: 6, bContinuousPlanReview: true, bContinuousCodeReview: false, bContinuousResultReview: true
    };
    const expectedSettings = await write(origin, 'PUT', path, limits, 200);
    const saved = await write(origin, 'PUT', path, { ...enabled, expectedSettings }, 200);
    assert.deepEqual(saved, enabled);

    for (const field of ['bContinuousPlanReview', 'bContinuousCodeReview', 'bContinuousResultReview']) {
        for (const invalid of ['true', 1, null, {}]) {
            await write(origin, 'PUT', path, { ...enabled, [field]: invalid }, 400);
        }

        const stale = { ...enabled, [field]: field === 'bContinuousCodeReview' };
        await write(origin, 'PUT', path, { ...limits, expectedSettings: stale }, 409);
    }

    for (const invalid of [0, 21, '4', 1.5, null]) {
        await write(origin, 'PUT', path, { ...enabled, resultReviewLimit: invalid }, 400);
    }

    await write(origin, 'PUT', path, { ...enabled, expectedSettings: { ...enabled, resultReviewLimit: 5 } }, 409);
    await write(origin, 'PUT', path, { ...limits, expectedSettings: limits }, 409);
    assert.deepEqual(await write(origin, 'PUT', path, limits, 200), enabled);
    assert.deepEqual(await (await fetch(origin + path)).json(), enabled);
}

async function verifyTimeoutSettings(origin: string): Promise<void> {

    const path = '/api/settings';
    const limits = { planReviewLimit: 1, codeReviewLimit: 20 };
    const timeouts = { ...defaultTimeouts, code: 1440, idle: 0 };
    const settings = { ...limits, timeouts };
    const expectedSettings = { ...limits, timeouts: defaultTimeouts };

    await write(origin, 'PUT', path, limits, 200);
    assert.deepEqual(await write(origin, 'PUT', path, { ...settings, expectedSettings }, 200), settings);
    await write(origin, 'PUT', path, { ...settings, expectedSettings: limits }, 409);
    await write(origin, 'PUT', path, { ...expectedSettings, expectedSettings }, 409);

    const invalid = [
        null, [], { idle: 10 }, { ...timeouts, idle: -1 }, { ...timeouts, idle: 1441 },
        { ...timeouts, code: 0 }, { ...timeouts, plan: 1441 }, { ...timeouts, verification: 1.5 },
        { ...timeouts, plan_review: '3' }, { ...timeouts, code_review: false }, { ...timeouts, extra: 1 }
    ];

    for (const value of invalid) {
        const bad = { ...limits, timeouts: value };
        await write(origin, 'PUT', path, bad, 400);
        await write(origin, 'PUT', path, { ...settings, expectedSettings: bad }, 400);
    }

    assert.deepEqual(await (await fetch(origin + path)).json(), settings);

    const legacy = { ...limits, planReviewLimit: 2 };
    await write(origin, 'PUT', path, { ...legacy, expectedSettings: limits }, 200);
    assert.deepEqual(await (await fetch(origin + path)).json(), { ...legacy, timeouts });
    assert.deepEqual(await write(origin, 'PUT', path, limits, 200), settings);
}

async function verifyRejections(origin: string): Promise<void> {

    const missingOrigin = await fetch(origin + '/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
    });

    assert.equal(missingOrigin.status, 403);

    for (const source of ['', 'http://other.invalid']) {
        const response = await fetch(origin + '/api/tasks', {
            method: 'POST',
            headers: { Origin: source, 'Content-Type': 'application/json' },
            body: JSON.stringify(draft)
        });

        assert.equal(response.status, 403);
    }

    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const badJson = await fetch(origin + '/api/tasks', { method: 'POST', headers, body: '{' });
    assert.equal(badJson.status, 400);

    const plain = await fetch(origin + '/api/tasks', { method: 'POST', headers: { Origin: origin }, body: '{}' });
    assert.equal(plain.status, 415);

    const invalid = [
        null, [], { ...draft, title: 1 }, { ...draft, title: '   ' }, { ...draft, title: 'x'.repeat(121) },
        { ...draft, content: '\t' }, { ...draft, content: 'x'.repeat(50001) }
    ];

    for (const data of invalid) {
        await write(origin, 'POST', '/api/tasks', data, 400);
    }

    await write(origin, 'POST', '/api/tasks', { ...draft, content: 'x'.repeat(400000) }, 413);
    await write(origin, 'PUT', '/api/tasks/test', { ...draft, expectedSequence: 0 }, 400);
    await write(origin, 'POST', '/api/tasks/test/notes', { text: 'x'.repeat(4001), expectedSequence: 1 }, 400);

    for (const limit of [0, 21, 2.5, '4']) {
        await write(origin, 'PUT', '/api/settings', { planReviewLimit: limit, codeReviewLimit: 3 }, 400);
    }

    assert.deepEqual(await (await fetch(origin + '/api/tasks')).json(), []);
}

async function verifyBridge(origin: string, file: string): Promise<void> {

    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(record).sort(), ['port', 'token', 'version']);
    assert.equal(record.version, 1);
    assert.match(record.token, /^[a-f0-9]{64}$/);
    assert.equal(origin, 'http://127.0.0.1:' + record.port);

    const bridge = origin + '/bridge/v1';
    const headers = { Authorization: 'Bearer ' + record.token, 'Content-Type': 'application/json' };
    const health = bridge + '/api/health';
    assert.deepEqual(await (await fetch(health, { headers })).json(), { version: 1 });
    assert.equal((await fetch(health)).status, 401);
    const wrong = { Authorization: 'Bearer ' + randomBytes(32).toString('hex') };
    assert.equal((await fetch(health, { headers: wrong })).status, 401);

    for (const source of ['', 'null', origin, 'http://other.invalid']) {
        assert.equal((await fetch(health, { headers: { ...headers, Origin: source } })).status, 403);
    }

    const cross = { ...headers, 'Sec-Fetch-Site': 'cross-site' };
    assert.equal((await fetch(health, { headers: cross })).status, 403);

    for (const path of ['/', '/index.html', '/api/unknown', '/api/tasks?url=http://other.invalid', '/api/cli/scan']) {
        assert.equal((await fetch(bridge + path, { headers })).status, 404);
    }

    const cli = await (await fetch(origin + '/api/cli')).json();
    assert.deepEqual(await (await fetch(bridge + '/api/cli', { headers })).json(), cli);
    const create = { method: 'POST', headers, body: JSON.stringify(draft) };
    assert.equal((await fetch(origin + '/api/tasks', create)).status, 403);
    const created = await fetch(bridge + '/api/tasks', create);
    assert.equal(created.status, 201);
    const task = await created.json() as TaskSnapshot;
    const path = '/api/tasks/' + task.id;
    assert.deepEqual(await (await fetch(origin + path)).json(), task);

    const edit = { ...draft, expectedSequence: task.sequence };
    const responses = await Promise.all([
        submit(origin, 'PUT', path, { ...edit, title: '网页修改' }),
        fetch(bridge + path, { method: 'PUT', headers, body: JSON.stringify({ ...edit, title: '插件修改' }) })
    ]);
    assert.deepEqual([responses[0].status, responses[1].status].sort(), [200, 409]);
    const snapshot = await (await fetch(origin + path)).json();
    assert.deepEqual(await (await fetch(bridge + path, { headers })).json(), snapshot);
    assert.equal((await fetch(bridge + path + '/stream', { headers })).status, 204);
}

async function runTray(bStopCommand: boolean): Promise<void> {

    using saved = mkdtempDisposableSync(join(tmpdir(), 'workbench-tray-'));
    const installRoot = resolve(import.meta.dirname, '../..');
    const hash = createHash('sha256').update(installRoot.toUpperCase()).digest('hex').slice(0, 24);
    const file = join(saved.path, 'AgentWorkbench', hash, 'bridge.json');
    const child = spawn(process.execPath, [main, '--tray'], {
        env: {
            ...process.env, AGENT_WORKBENCH_SAVED: saved.path, PORT: '0',
            PATH: saved.path, USERPROFILE: saved.path, LOCALAPPDATA: saved.path, APPDATA: saved.path, ProgramFiles: saved.path
        },
        windowsHide: true,
        timeout: 15000
    });

    const closed = once(child, 'close');

    try {
        const lines = createInterface({ input: child.stdout });
        const first = await lines[Symbol.asyncIterator]().next();
        assert.ok(!first.done);
        assert.match(first.value, /^http:\/\/127\.0\.0\.1:\d+\/$/);

        if (bStopCommand) {
            const origin = new URL(first.value).origin;
            await verifyRejections(origin);
            await verifySettingsConflict(origin);
            await verifyChanges(origin);
            await verifyTimeoutSettings(origin);
            await verifyBridge(origin, file);
            child.stdin.write('stop\r\n');
        } else {
            assert.ok(existsSync(file));
            child.stdin.end();
        }

        assert.equal((await closed)[0], 0);
        assert.equal(existsSync(file), false);
    } finally {
        if (child.exitCode === null) {
            child.kill();
        }

        await closed;
    }
}

async function testWeb(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'workbench-web-'));
    const web = join(root.path, 'web');
    mkdirSync(join(web, 'assets'), { recursive: true });
    writeFileSync(join(web, 'index.html'), '<title>工作台</title>');
    writeFileSync(join(web, 'assets', 'main-01.js'), 'export {}');
    writeFileSync(join(web, 'secret.js'), 'private');
    mkdirSync(join(root.path, 'Saved', 'Core'), { recursive: true });
    writeFileSync(join(root.path, 'Saved', 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

    const server = createWorkbenchServer(join(root.path, 'Saved'), web);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    try {
        const address = server.address();
        assert.ok(address);
        assert.ok(typeof address !== 'string');
        const origin = 'http://127.0.0.1:' + address.port;
        const home = await fetch(origin);
        assert.equal((await fetch(origin + '/bridge/v1/api/health')).status, 404);
        assert.match(home.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
        assert.equal(await home.text(), '<title>工作台</title>');
        assert.equal(await (await fetch(origin + '/assets/main-01.js')).text(), 'export {}');

        for (const path of ['/secret.js', '/Saved/Core/settings.json', '/assets/..%2fsecret.js', '/assets/..%5csecret.js']) {
            assert.equal((await fetch(origin + path)).status, 404);
        }

        const request = get(origin, { headers: { Host: 'malicious.invalid' } });
        const [response] = await once(request, 'response');
        response.resume();
        assert.equal(response.statusCode, 403);

        await verifyReviewSettings(origin);
        writeFileSync(join(root.path, 'Saved', 'Core', 'settings.json'), 'invalid');
        const unavailable = await fetch(origin + '/api/settings');
        assert.equal(unavailable.status, 500);
        assert.deepEqual(await unavailable.json(), { message: '工作台无法完成请求。' });
    } finally {
        server.close();
        server.closeAllConnections();
        await once(server, 'close');
    }
}

test('托盘模式校验输入、同步任务和设置，收到 stop 后关闭事件流', runTray.bind(null, true));
test('托盘管道关闭后服务退出', runTray.bind(null, false));
test('仅从本机提供工作台静态资源', testWeb);
