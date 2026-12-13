import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CliService } from '../server/cli/service.js';
import { createWorkbenchServer } from '../server/http.js';
import { WorkbenchStore } from '../server/store.js';
import { chooseModel, type CliChoice, type CliEntry } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';

const request = { title: '测试需求', content: '不应发送给模型的正文' };
const fixture = String.raw`
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);

if (args[0] === '--version') {
    console.log('v1.0.0');
} else if (args[0] === '--help') {
    console.log('--model --resume');
} else {
    const prompt = readFileSync(0, 'utf8').trim();
    const model = args[1];
    appendFileSync(join(__dirname, 'calls'), model + '\n');
    let bFail = false;

    if (model === 'beta') {
        bFail = !existsSync(join(__dirname, 'fixed'));
    }

    const text = bFail ? 'invalid' : prompt.split(' ').pop();
    console.log(JSON.stringify({ text, model, sessionId: 'demo' }));
}
`;

async function install(root: string): Promise<CliChoice[]> {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), fixture);
    const executable = join(root, 'fixture.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\mock.cjs" %*');

    mkdirSync(join(root, 'Core'));
    writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

    const service = new CliService(root);
    const entry = await service.handle('/api/cli/save', {
        id: '', revision: 0, name: '模拟入口', template: 'custom', format: 'json', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: ['--model', '{model}', '--resume', '{session}'],
        models: [{ provider: 'mock', model: 'alpha' }, { provider: 'mock', model: 'beta' }]
    }, new AbortController().signal) as CliEntry;

    return entry.config.models.map(chooseModel.bind(null, entry.config));
}

async function start(root: string) {

    const server = createWorkbenchServer(root, join(root, 'web'));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address);
    assert.ok(typeof address !== 'string');

    return { server, origin: 'http://127.0.0.1:' + address.port };
}

async function send(origin: string, method: string, path: string, data: object, status: number): Promise<TaskSnapshot> {

    const response = await fetch(origin + path, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));

    return body as TaskSnapshot;
}

async function readTask(origin: string, id: string): Promise<TaskSnapshot> {

    const response = await fetch(origin + '/api/tasks/' + id);
    assert.equal(response.status, 200);

    return await response.json() as TaskSnapshot;
}

async function complete(origin: string, id: string): Promise<TaskSnapshot> {

    const deadline = Date.now() + 10000;
    let current = await readTask(origin, id);

    while (current.status === 'preparing') {
        assert.ok(Date.now() < deadline, '后台验证未完成');
        await delay(40);
        current = await readTask(origin, id);
    }

    return current;
}

async function retryFailed(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'prepare-test-'));
    const choices = await install(root.path);
    const folder = join(root.path, 'node_modules', 'fixture');
    const calls = join(folder, 'calls');
    const { server, origin } = await start(root.path);
    await using lifetime = server;

    const draftId = randomUUID();
    const draftPath = '/api/drafts/' + draftId;
    const partial = { title: '', content: request.content, choices, expectedSequence: 0 };
    await send(origin, 'PUT', draftPath, { ...partial, content: 'x'.repeat(50001) }, 400);
    await send(origin, 'PUT', draftPath, { ...partial, choices: [{}] }, 400);
    const draft = await send(origin, 'PUT', draftPath, partial, 200);
    assert.equal(draft.status, 'draft');
    assert.deepEqual(draft.choices, choices);
    assert.equal(existsSync(calls), false);

    const creation = { ...request, choices, draftId, expectedSequence: draft.sequence };
    const task = await send(origin, 'POST', '/api/tasks', creation, 201);
    assert.equal(task.status, 'preparing');
    assert.equal(task.id, draftId);
    assert.equal(task.content, request.content);
    await send(origin, 'POST', '/api/tasks', creation, 409);
    await send(origin, 'PUT', draftPath, { ...partial, expectedSequence: task.sequence }, 409);

    const failed = await complete(origin, task.id);
    assert.equal(failed.status, 'failed');
    assert.ok(failed.preparation);
    assert.match(failed.preparation.message, /beta.*校验码/);
    assert.equal(failed.preparation.completed, 2);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\n');

    writeFileSync(join(folder, 'fixed'), '');
    const path = '/api/tasks/' + task.id + '/retry';
    const retry = { expectedSequence: failed.sequence };
    await send(origin, 'POST', path, { ...retry, choices: [] }, 400);
    await send(origin, 'POST', path, retry, 200);
    await send(origin, 'POST', path, retry, 409);

    const ready = await complete(origin, task.id);
    assert.equal(ready.status, 'ready');
    assert.equal(ready.content, request.content);
    assert.ok(ready.bindings);
    assert.equal(ready.bindings.length, 2);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\nbeta\n');
    assert.equal(new WorkbenchStore(root.path).list().length, 1);
}

async function recoverInterrupted(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'restart-test-'));
    const choices = await install(root.path);
    const store = new WorkbenchStore(root.path);
    const pending = store.submit('', { ...request, expectedSequence: 0 }, choices);
    const { server, origin } = await start(root.path);
    await using lifetime = server;

    const interrupted = await readTask(origin, pending.id);
    assert.equal(interrupted.status, 'interrupted');
    assert.deepEqual(interrupted.choices, choices);
    assert.equal(existsSync(join(root.path, 'node_modules', 'fixture', 'calls')), false);

    const path = '/api/tasks/' + pending.id + '/retry';
    const retry = { expectedSequence: interrupted.sequence, choices: [choices[0]] };
    await send(origin, 'POST', path, retry, 200);
    const ready = await complete(origin, pending.id);
    assert.equal(ready.status, 'ready');
    assert.deepEqual(ready.choices, retry.choices);
    assert.equal(ready.content, request.content);
    await send(origin, 'POST', path, { expectedSequence: ready.sequence }, 409);
}

test('先存草稿再后台验证，失败后续接同一任务，只重试未通过的模型', retryFailed);
test('服务重启保留验证中任务，手动调整选择并继续前不调用模型', recoverInterrupted);
