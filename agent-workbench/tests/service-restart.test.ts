import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { createWorkbenchServer } from '../server/http.js';

const token = randomBytes(32).toString('hex');
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const route = '/bridge/v1/api/service/restart';
const confirmed = { method: 'POST', headers, body: JSON.stringify({ confirmed: true }) };

async function listen(server: Server): Promise<string> {

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address);
    assert.ok(typeof address === 'object');

    return 'http://127.0.0.1:' + address.port;
}

async function close(server: Server): Promise<void> {

    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
}

async function pendingWrite(server: Server, origin: string): Promise<void> {

    const received = once(server, 'request');
    const upload = request(origin + '/api/tasks', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }
    });
    const reply = once(upload, 'response');
    upload.write('{');
    await received;

    try {
        assert.equal((await fetch(origin + route, confirmed)).status, 409);
    } finally {
        upload.end('}');
        const [response] = await reply;
        response.resume();
    }
}

async function verifyRestart(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb-restart-'));
    const restart = mock.fn();
    const server = createWorkbenchServer(root.path, root.path, token, restart);
    const origin = await listen(server);
    const endpoint = origin + route;

    try {
        const browser = { 'Content-Type': 'application/json', Origin: origin };
        assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401);
        assert.equal((await fetch(endpoint, { headers })).status, 404);
        assert.equal((await fetch(endpoint, { ...confirmed, headers: { ...headers, ...browser } })).status, 403);
        assert.equal((await fetch(origin + '/api/service/restart', { ...confirmed, headers: browser })).status, 404);

        for (const data of [{}, { confirmed: 'true' }, { confirmed: false }, { confirmed: true, force: true }]) {
            const response = await fetch(endpoint, { ...confirmed, body: JSON.stringify(data) });
            assert.equal(response.status, 400);
        }

        await pendingWrite(server, origin);
        assert.equal(restart.mock.callCount(), 0);
        const response = await fetch(endpoint, confirmed);
        assert.equal(response.status, 202);
        assert.deepEqual(await response.json(), { restarting: true });
        assert.equal((await fetch(endpoint, confirmed)).status, 409);
        assert.equal((await fetch(origin + '/api/tasks', { ...confirmed, headers: browser })).status, 409);
        assert.equal(restart.mock.callCount(), 1);
    } finally {
        await close(server);
    }
}

async function unsupportedTray(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb-legacy-tray-'));
    const server = createWorkbenchServer(root.path, root.path, token);
    const origin = await listen(server);

    try {
        assert.equal((await fetch(origin + route, confirmed)).status, 501);
        assert.equal((await fetch(origin + '/api/tasks')).status, 200);
    } finally {
        await close(server);
    }
}

test('仅允许已确认的插件请求重启，写入中拒绝重启，重启中不再接单', verifyRestart);
test('旧托盘没有自动拉起能力时拒绝重启并保持服务可用', unsupportedTray);
