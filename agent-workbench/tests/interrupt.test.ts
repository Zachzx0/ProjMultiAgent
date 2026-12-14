import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CliRegistry } from '../server/cli/registry.js';
import { createWorkbenchServer } from '../server/http.js';
import { WorkbenchStore } from '../server/store.js';
import { chooseModel, type CliChoice } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';

const draft = { title: '后台验证', content: '保留任务正文' };
const token = randomBytes(32).toString('hex');
const fixture = String.raw`
const { spawn } = require('node:child_process');
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const command = process.argv[2];

if (command === '--version') {
    console.log('v1.2.3');
} else if (command === '--help') {
    console.log('--model --resume');
} else if (command === 'child') {
    setTimeout(process.exit, 20000, 0);
} else {
    const model = process.argv[3];
    const prompt = readFileSync(0, 'utf8').trim();
    const marker = join(__dirname, model + '.pid');
    appendFileSync(join(__dirname, model + '.calls'), '1');

    let bWait = false;

    if (model !== 'fast') {
        bWait = !existsSync(marker);
    }

    if (bWait) {
        const child = spawn(process.execPath, [__filename, 'child'], { windowsHide: true, stdio: 'ignore' });
        writeFileSync(marker, String(child.pid));
    } else {
        console.log(JSON.stringify({ text: prompt.split(' ').pop(), model, sessionId: 'mock' }));
    }
}
`;

function install(root: string, folder: string): CliChoice[] {

    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), fixture);
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\mock.cjs" %*');

    mkdirSync(join(root, 'Core'));
    writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));
    const { config } = new CliRegistry(root).save({
        id: '', revision: 0, name: '模拟入口', template: 'custom', format: 'json', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: ['--model', '{model}', '--resume', '{session}'],
        models: [
            { provider: 'mock', model: 'fast', agentName: '起草者' },
            { provider: 'mock', model: 'slow' },
            { provider: 'mock', model: 'other' }
        ]
    });

    return config.models.map(chooseModel.bind(null, config));
}

async function post(origin: string, path: string, data: object, status: number): Promise<TaskSnapshot> {

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (origin.endsWith('/bridge/v1')) {
        headers.Authorization = 'Bearer ' + token;
    } else {
        headers.Origin = origin;
    }

    const response = await fetch(origin + '/api/tasks' + path, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));

    return body as TaskSnapshot;
}

async function waitForChild(folder: string, model: string): Promise<number> {

    const marker = join(folder, model + '.pid');
    const deadline = Date.now() + 10000;

    while (!existsSync(marker)) {
        assert.ok(Date.now() < deadline, '模拟 CLI 未启动 ' + model);
        await delay(25);
    }

    return Number(readFileSync(marker, 'utf8'));
}

async function finished(store: WorkbenchStore, id: string): Promise<TaskSnapshot> {

    const deadline = Date.now() + 10000;
    let task = store.get(id);

    while (task.status === 'preparing') {
        assert.ok(Date.now() < deadline, '验证未结束');
        await delay(25);
        task = store.get(id);
    }

    return task;
}

async function interrupt(origin: string, task: TaskSnapshot): Promise<TaskSnapshot> {

    const path = '/' + task.id + '/interrupt';
    const expectedSequence = task.sequence;
    await post(origin, path, { expectedSequence }, 400);
    await post(origin, path, { expectedSequence, confirmed: 'true' }, 400);
    await post(origin, path, { confirmed: true }, 400);
    await post(origin, path, { expectedSequence: expectedSequence - 1, confirmed: true }, 409);

    const stream = await fetch(origin + '/api/events', {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(10000)
    });
    assert.ok(stream.body);
    const reader = stream.body.getReader();
    let stopped: TaskSnapshot;

    try {
        const data = { expectedSequence, confirmed: true };
        stopped = await post(origin, path, data, 200);
        const event = JSON.stringify({ id: task.id, sequence: stopped.sequence });
        let text = '';

        while (!text.includes('event: change\ndata: ' + event + '\n\n')) {
            const chunk = await reader.read();
            assert.equal(chunk.done, false);
            text += new TextDecoder().decode(chunk.value);
        }

        await post(origin, path, { ...data, expectedSequence: stopped.sequence }, 409);
    } finally {
        await reader.cancel();
    }

    return stopped;
}

async function interruptOneTask(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'interrupt-test-'));
    const folder = join(root.path, 'node_modules', 'fixture');
    const [fast, slow, other] = install(root.path, folder);
    const store = new WorkbenchStore(root.path);
    const server = createWorkbenchServer(root.path, join(root.path, 'web'), token);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let concurrent: TaskSnapshot;
    let otherPid: number;

    try {
        const address = server.address();
        assert.ok(address);
        assert.ok(typeof address !== 'string');
        const origin = 'http://127.0.0.1:' + address.port;
        const task = await post(origin, '', { ...draft, choices: [fast, slow] }, 201);
        concurrent = await post(origin, '', { ...draft, choices: [other] }, 201);
        const pid = await waitForChild(folder, 'slow');
        otherPid = await waitForChild(folder, 'other');

        const current = store.get(task.id);
        assert.ok(current.preparation);
        assert.match(current.preparation.message, /起草者.*fast.*通过/);
        const bridge = origin + '/bridge/v1';
        const output = await fetch(bridge + '/api/tasks/' + current.id + '/stream', {
            headers: { Authorization: 'Bearer ' + token },
            signal: AbortSignal.timeout(10000)
        });
        assert.equal(output.status, 200);
        assert.ok(output.body);
        await output.body.cancel();

        const stopped = await interrupt(bridge, current);
        assert.throws(process.kill.bind(process, pid, 0), { code: 'ESRCH' });
        assert.equal(stopped.status, 'interrupted');
        assert.equal(stopped.sequence, current.sequence + 1);
        assert.equal(stopped.content, draft.content);
        assert.deepEqual(stopped.bindings, current.bindings);
        assert.deepEqual(stopped.choices, [fast, slow]);
        assert.ok(stopped.preparation);
        assert.equal(stopped.preparation.completed, 1);
        assert.match(stopped.preparation.message, /用户.*中断/);
        assert.deepEqual(store.get(task.id), stopped);

        await post(bridge, '/' + task.id + '/retry', { expectedSequence: stopped.sequence }, 200);
        await post(origin, '/' + task.id + '/interrupt', { expectedSequence: current.sequence, confirmed: true }, 409);
        const ready = await finished(store, task.id);
        assert.equal(ready.status, 'ready');
        assert.equal(readFileSync(join(folder, 'fast.calls'), 'utf8'), '1');
        assert.equal(readFileSync(join(folder, 'slow.calls'), 'utf8'), '11');
        assert.equal(store.get(concurrent.id).status, 'preparing');
        assert.equal(process.kill(otherPid, 0), true);
    } finally {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    }

    const shutdown = await finished(store, concurrent.id);
    assert.equal(shutdown.status, 'interrupted');
    assert.ok(shutdown.preparation);
    assert.match(shutdown.preparation.message, /服务退出/);
    assert.throws(process.kill.bind(process, otherPid, 0), { code: 'ESRCH' });
}

test('确认中断只停止指定任务的 CLI 进程树，保留进度并允许续接，其他任务仍响应服务退出', interruptOneTask);
