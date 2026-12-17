import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AcpConnection } from '../server/cli/acp-connection.js';
import { SampleDirectory } from '../server/cli/workspace.js';

const fixture = String.raw`
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

function line(message) {

    return JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n';
}

const update = line({ method: 'session/update', params: { text: '中文' } });

for await (const text of createInterface({ input: process.stdin })) {
    const { jsonrpc, id, method, params, result, error } = JSON.parse(text);

    if (jsonrpc !== '2.0') {
        process.exit(1);
    }

    if (method === 'initialize') {
        const bytes = Buffer.from(update);
        const cut = bytes.indexOf('中') + 1;
        process.stdout.write(bytes.subarray(0, cut));
        await delay(20);
        process.stdout.write(bytes.subarray(cut));
        process.stdout.write(line({ method: 'ignored' }) + line({ id, result: { pid: process.pid } }));
    } else if (method === 'permissions') {
        process.stdout.write(line({ id: 'permission', method: 'session/request_permission' }));
    } else if (id === 'permission') {
        if (result.outcome.outcome !== 'cancelled') {
            process.exit(2);
        }

        process.stdout.write(line({ id: 'tool', method: 'fs/read_text_file' }));
    } else if (id === 'tool') {
        process.stdout.write(line({ id: 2, result: { pid: process.pid, code: error.code } }));
    } else if (method === 'session/prompt') {
        const child = spawn(process.execPath, ['-e', 'setTimeout(process.exit, 20000)'], {
            windowsHide: true, stdio: 'ignore'
        });
        writeFileSync('child.pid', String(child.pid));
        process.stdout.write(update);
    } else if (method === 'session/cancel') {
        writeFileSync('cancelled', params.sessionId);
    } else if (method === 'drift') {
        const update = { sessionUpdate: 'current_mode_update', currentModeId: 'default' };
        process.stdout.write(line({ id, result: {} }) + line({ method: 'session/update', params: { update } }));
    } else if (method === 'blank') {
        process.stdout.write('\r\n  \n' + line({ id, result: { accepted: true } }));
    } else if (method === 'encoding') {
        process.stdout.write(Buffer.from([0xff, 0x0a]));
    } else if (method === 'partial') {
        process.stdout.write(line({ id, result: {} }).trim());
        process.exit(0);
    } else if (method === 'oversize') {
        process.stdout.write('x'.repeat(33 * 1024 * 1024));
    } else {
        process.stderr.write('SECRET');
        process.stdout.write(params.raw);
    }
}
`;

function install(root: string): string {

    const folder = join(root, 'node_modules');
    mkdirSync(folder);
    writeFileSync(join(folder, 'mock.mjs'), fixture);
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\mock.mjs" %*');

    return executable;
}

function failUpdate(): void {

    throw new Error('CLI ACP SECRET');
}

test('ACP reuses one process, decodes split UTF-8 and denies client requests', async function testReuse() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'acp-'));
    await using connection = new AcpConnection(install(root.path), [], root.path);
    const signal = AbortSignal.timeout(5000);
    const updates: unknown[] = [];
    const first = connection.request('initialize', {}, signal, updates.push.bind(updates));
    await assert.rejects(connection.request('other', {}, signal), /尚未完成/);
    const initialized = await first;
    assert.deepEqual(updates, [{ text: '中文' }]);
    assert.ok(connection.spawnMs >= 0);

    const response = await connection.request('permissions', {}, signal);
    assert.deepEqual(response, { pid: initialized.pid, code: -32601 });
    assert.equal(connection.bClosed, false);
    assert.deepEqual(await connection.request('blank', {}, signal), { accepted: true });
});

test('ACP notifies cancellation and stops even when the agent ignores it', async function testCancel() {

    await using root = new SampleDirectory('acp-cancel');
    await using connection = new AcpConnection(install(root.path), [], root.path);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    const pending = connection.request('session/prompt', { sessionId: 'turn' }, signal, controller.abort.bind(controller));
    await assert.rejects(pending, /CLI 已取消/);
    await connection[Symbol.asyncDispose]();
    assert.equal(readFileSync(join(root.path, 'cancelled'), 'utf8'), 'turn');
    const pid = Number(readFileSync(join(root.path, 'child.pid'), 'utf8'));
    assert.throws(process.kill.bind(process, pid, 0), { code: 'ESRCH' });
    assert.equal(connection.bClosed, true);
    await assert.rejects(connection.request('initialize', {}, signal), /已关闭/);
});

test('ACP 两次请求之间发生权限变更时关闭连接', async function rejectIdleDrift() {

    await using root = new SampleDirectory('acp-drift');
    await using connection = new AcpConnection(install(root.path), [], root.path);
    const signal = AbortSignal.timeout(5000);
    await connection.request('drift', {}, signal);
    await assert.rejects(connection.request('session/prompt', {}, signal), /已关闭/);
});

test('ACP rejects corrupt, oversized, partial and failed responses without leaking data', async function testFailure() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'acp-'));
    const executable = install(root.path);

    const replies = new Map([
        ['SECRET\n', '输出行不是有效的 JSON'],
        ['{"jsonrpc":"2.0","id":2,"result":{}}\n', '回复编号不匹配'],
        ['{"jsonrpc":"2.0","id":1,"error":{"code":-1,"message":"SECRET"}}\n', '请求失败'],
        ['{"jsonrpc":"2.0","id":1,"result":[]}\n', '消息类型无效'],
        ['{"jsonrpc":"2.0","method":"SECRET","result":{}}\n', '消息冲突'],
        ['{"jsonrpc":"2.0","method":"SECRET","id":{}}\n', '请求编号无效']
    ]);

    for (const [raw, reason] of replies) {
        await using connection = new AcpConnection(executable, [], root.path);
        const pending = connection.request('invalid', { raw }, AbortSignal.timeout(5000));
        await assert.rejects(pending, { message: 'CLI ACP ' + reason });
        assert.equal(connection.bClosed, true);
    }

    const failures = new Map([
        ['partial', /^Error: CLI ACP (输出意外结束|进程已退出)$/],
        ['oversize', /^Error: CLI ACP 输出超出大小限制$/],
        ['encoding', /^Error: CLI ACP 输出不是有效的 UTF-8$/],
        ['initialize', /^Error: CLI ACP 会话更新处理失败$/]
    ]);

    for (const [method, expected] of failures) {
        await using connection = new AcpConnection(executable, [], root.path);
        const pending = connection.request(method, {}, AbortSignal.timeout(5000), failUpdate);
        await assert.rejects(pending, expected);
        assert.equal(connection.bClosed, true);
    }

    await using missing = new AcpConnection(join(root.path, 'missing.exe'), [], root.path);
    await assert.rejects(missing.request('initialize', {}, AbortSignal.timeout(5000)), /^Error: CLI ACP /);
});
