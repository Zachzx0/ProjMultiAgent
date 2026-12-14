import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { Harness } from './host.mjs';

const installation = resolve('../agent-workbench');
const id = randomUUID();
const taskId = randomUUID();
const sessionId = 'session-local-integration';
const choices = [
    { id, revision: 1, provider: 'mock', model: 'lead' },
    { id, revision: 1, provider: 'mock', model: 'review' }
];

function isolate(root) {

    const cli = join(root, 'node_modules', 'fixture');
    mkdirSync(cli, { recursive: true });
    copyFileSync('tests/model.cjs', join(cli, 'main.cjs'));
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\main.cjs" %*');
    const config = {
        id, revision: 1, name: 'Local test', template: 'custom', format: 'json', executable,
        versionArgs: ['--version'], helpArgs: ['--help'],
        runArgs: ['run', '--model', '{model}'], resumeArgs: ['run', '--model', '{model}', '--resume', '{session}'],
        models: [{ provider: 'mock', model: 'lead' }, { provider: 'mock', model: 'review' }]
    };
    const core = join(root, 'Saved', 'Core');
    mkdirSync(core, { recursive: true });

    const check = { bReady: false, version: '', message: '', checkedAt: '' };
    const registry = { schema: 1, entries: [{ config, check, verifications: [] }] };
    writeFileSync(join(core, 'cli-configs.json'), JSON.stringify(registry));
}

async function start(root) {

    const child = spawn(process.execPath, [join(installation, 'dist/server/main.js'), '--tray', '--restartable'], {
        cwd: installation, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], timeout: 65000,
        env: {
            PATH: root, HOME: root, TEMP: root, TMP: root, LOCALAPPDATA: root, APPDATA: root, USERPROFILE: root,
            ProgramFiles: root, SystemRoot: process.env.SystemRoot, AGENT_WORKBENCH_SAVED: join(root, 'Saved'), PORT: '0'
        }
    });

    const output = createInterface({ input: child.stdout });
    const [url] = await once(output, 'line', { signal: AbortSignal.timeout(18000) });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    return { child, url };
}

async function stop(child) {

    const exit = once(child, 'exit', { signal: AbortSignal.timeout(12000) });
    child.stdin.end('stop\n');
    const [code] = await exit;
    assert.equal(code, 0);
}

async function execute(host, url) {

    assert.equal((await host.api('/api/health')).version, 1);
    const empty = { epoch: '', revision: 0, preview: 0 };
    const first = await host.call({ action: 'watch', taskId: '', cursor: empty });
    const change = host.call({ action: 'watch', taskId: '', cursor: first });
    const draft = { title: 'integration', content: 'local fixture', choices, expectedSequence: 0 };
    const saved = await host.api('/api/drafts/' + taskId, 'PUT', draft);
    const changed = await change;
    assert.ok(changed.revision > first.revision);
    await host.call({ action: 'select', sessionId, taskId });
    await host.api('/api/drafts/' + taskId, 'PUT', draft, 409);
    await host.api('/api/tasks', 'POST', {
        ...draft, draftId: taskId, bExecute: true, expectedSequence: saved.sequence, directory: ''
    }, 201);
    assert.deepEqual(await host.call({ action: 'restart', data: { confirmed: true } }, 409), { code: 'bridgeBusy' });

    let cursor = empty;
    let bOutput = false;
    const end = Date.now() + 25000;

    while (Date.now() < end) {
        const update = await host.call({ action: 'watch', taskId, cursor });
        const { epoch, revision, preview } = update;
        cursor = { epoch, revision, preview };

        if (update.output && update.output.entries.length) {
            bOutput = true;
        }

        const current = await host.api('/api/tasks/' + taskId);

        if (current.status === 'running' && bOutput) {
            break;
        }

        assert.ok(['running', 'preparing', 'ready'].includes(current.status), JSON.stringify(current));
    }

    assert.ok(bOutput, 'Missing live model output');
    await host.unmount();

    let snapshot;

    do {
        const response = await fetch(url + 'api/tasks/' + taskId);
        snapshot = await response.json();

        if (snapshot.status !== 'running') {
            break;
        }

        await sleep(120);
    } while (Date.now() < end);

    assert.equal(snapshot.status, 'completed', JSON.stringify(snapshot));
    assert.equal(snapshot.execution.result, 'Result A');
    await host.mount();
    assert.equal((await host.call({ action: 'links', sessionId })).selected, taskId);
    assert.equal((await host.api('/api/tasks/' + taskId)).sequence, snapshot.sequence);
    await host.unmount();
}

async function restartIdle(host, root, child) {

    await host.mount();
    const before = await host.api('/api/tasks/' + taskId);
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(12000) });
    const pending = host.call({ action: 'restart', data: { confirmed: true } });
    const [code] = await exited;
    assert.equal(code, 75);

    // 模拟托盘收到专用退出码后重新拉起服务，宿主需等待新凭据验证通过。
    const next = await start(root);

    try {
        assert.deepEqual(await pending, {});
        assert.deepEqual(await host.api('/api/tasks/' + taskId), before);
        assert.equal((await host.call({ action: 'links', sessionId })).selected, taskId);
    } finally {
        await host.unmount();
        await stop(next.child);
    }
}

async function testIntegration(root) {

    isolate(root);
    process.env.LOCALAPPDATA = root;
    const host = new Harness();
    const { child, url } = await start(root);

    try {
        await host.mount();
        await execute(host, url);
        await restartIdle(host, root, child);
        assert.deepEqual(readFileSync(join(root, 'steps'), 'utf8').trim().split('\n'),
            ['lead/plan', 'review/plan_review', 'lead/code', 'review/code_review']);
    } finally {
        if (child.exitCode === null) {
            await stop(child);
        }
    }

    await host.mount();
    const failure = await host.call({ action: 'request', path: '/api/health' }, 503);
    assert.equal(failure.code, 'bridgeOffline');
    await host.unmount();
}

using directory = mkdtempDisposableSync(join(tmpdir(), 'awb-plugin-'));
await testIntegration(directory.path);
console.log('PASS real service, two simulated models, streams, busy refusal, idle restart and reconnect');
