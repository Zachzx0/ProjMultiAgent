import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Harness } from './host.mjs';

async function selections() {

    const host = new Harness();
    await host.mount();
    const first = randomUUID();
    const second = randomUUID();
    const sessionId = 'session-one';

    await Promise.all([
        host.call({ action: 'select', sessionId, taskId: first }),
        host.call({ action: 'select', sessionId, taskId: second })
    ]);

    await host.unmount();
    await host.mount();
    const saved = await host.call({ action: 'links', sessionId });
    assert.deepEqual(saved.ids, [first, second]);
    assert.equal(saved.selected, second);
    assert.deepEqual(await host.call({ action: 'links', sessionId: '' }), { ids: [], selected: '' });
    assert.deepEqual(await host.call({ action: 'links', sessionId: 'session-two' }), { ids: [], selected: '' });
    await host.call({ action: 'select', sessionId, taskId: first });
    assert.deepEqual(await host.call({ action: 'links', sessionId }), { ids: [first, second], selected: first });
    await host.unmount();
    await host.mount('C:/another');
    assert.deepEqual((await host.call({ action: 'links', sessionId })).ids, []);
    await host.unmount();
}

async function invalidInput() {

    const host = new Harness();
    await host.mount();

    for (const path of ['/api/../test', '/api/tasks?token=wrong', 'https://example.com/', '/api/events', '/api/tasks/one/stream']) {
        await host.api(path, 'GET', undefined, 400);
    }

    await host.call({ action: 'request', path: '/api/tasks', method: 'DELETE' }, 400);
    await host.call({ action: 'start', args: ['other'] }, 400);
    await host.call({ action: 'start', path: '/api/service/restart' }, 400);
    await host.call({ action: 'restart' }, 400);
    await host.call({ action: 'restart', data: { confirmed: false } }, 400);
    await host.call({ action: 'restart', data: { confirmed: 'true' } }, 400);
    await host.call({ action: 'restart', data: { confirmed: true, port: 1234 } }, 400);
    await host.call({ action: 'restart', data: { confirmed: true }, method: 'POST' }, 400);
    await host.api('/api/service/restart', 'POST', { confirmed: true }, 400);
    await host.call({ action: 'select', sessionId: 'a', taskId: '../other' }, 400);
    await host.call({ action: 'watch', taskId: '../other' }, 400);
    await host.call({ action: 'links', sessionId: 3 }, 400);
    await host.unmount();
}

const restart = { action: 'restart', data: { confirmed: true } };

class MockService {
    status = 202;

    calls = [];

    async respond(url, options) {

        const { method, headers, body, redirect } = options;
        this.calls.push({ url, method, authorization: headers.Authorization, body, redirect });

        if (method === 'GET') {
            return Response.json({ version: 1 });
        }

        return Response.json({ restarting: true, message: 'private' }, { status: this.status });
    }
}

async function serviceLifecycle(context) {

    const host = new Harness();
    const service = new MockService();
    context.mock.method(globalThis, 'fetch', service.respond.bind(service));
    const previous = process.env.LOCALAPPDATA;
    const root = mkdtempSync(join(tmpdir(), 'workbench-host-'));

    try {
        process.env.LOCALAPPDATA = root;
        await host.mount(root);
        assert.deepEqual(await host.call(restart, 503), { code: 'bridgeOffline' });

        const hash = createHash('sha256').update(root.toUpperCase()).digest('hex').slice(0, 24);
        const folder = join(root, 'AgentWorkbench', hash);
        mkdirSync(folder, { recursive: true });
        const file = join(folder, 'bridge.json');
        const current = { version: 1, port: 12888, token: 'a'.repeat(64) };
        writeFileSync(file, JSON.stringify(current));

        const errors = [
            [409, 409, 'bridgeBusy'],
            [404, 409, 'bridgeRestartUnsupported'],
            [501, 409, 'bridgeRestartUnsupported'],
            [500, 503, 'bridgeRestartFailed'],
            [200, 503, 'bridgeRestartFailed'],
            [401, 503, 'bridgeOffline']
        ];

        for (const [status, expected, code] of errors) {
            service.status = status;
            assert.deepEqual(await host.call(restart, expected), { code });
        }

        assert.equal(service.calls.length, errors.length);
        service.calls.length = 0;
        service.status = 202;

        const pending = host.call(restart);
        await nextTurn();
        assert.deepEqual(await host.call(restart, 409), { code: 'bridgeBusy' });
        assert.deepEqual(await host.call({ action: 'start' }, 409), { code: 'bridgeBusy' });
        assert.deepEqual(service.calls, [{
            url: 'http://127.0.0.1:12888/bridge/v1/api/service/restart',
            method: 'POST',
            authorization: 'Bearer ' + current.token,
            body: JSON.stringify(restart.data),
            redirect: 'error'
        }]);

        const next = { version: 1, port: 12889, token: 'b'.repeat(64) };
        writeFileSync(file, JSON.stringify(next));
        assert.deepEqual(await pending, {});
        assert.deepEqual(await host.call({ action: 'start' }), {});

        const health = {
            url: 'http://127.0.0.1:12889/bridge/v1/api/health',
            method: 'GET',
            authorization: 'Bearer ' + next.token,
            body: undefined,
            redirect: 'error'
        };
        assert.deepEqual(service.calls.slice(1), [health, health]);
    } finally {
        if (previous === undefined) {
            delete process.env.LOCALAPPDATA;
        } else {
            process.env.LOCALAPPDATA = previous;
        }

        await host.unmount();
        rmSync(root, { recursive: true, force: true });
    }
}

function packageContents() {

    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    assert.equal(manifest.engines.dsh, '^0.3.0-rc.1');
    assert.equal(manifest.dsh.client.platform, 'web');
    assert.ok(readFileSync(manifest.dsh.bundle.patch, 'utf8').includes(manifest.name));
    assert.ok(statSync(manifest.exports['./icon']).size <= 256 * 1024);

    for (const language of ['zh', 'en']) {
        const { meta } = JSON.parse(readFileSync('locale/' + language + '.json', 'utf8'));
        assert.ok(meta.title && meta.description);
        assert.ok(statSync(meta.detail).size <= 1024 * 1024);
    }
}

test('Associations survive reload and stay isolated by installation and session', selections);
test('The Host rejects malformed, streaming and non-workbench targets', invalidInput);
test('Restart requires a new healthy service and excludes concurrent starts or restarts', serviceLifecycle);
test('Bundle resources match the declared desktop version', packageContents);
