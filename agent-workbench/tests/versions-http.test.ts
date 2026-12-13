import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CliBinding } from '../shared/cli.js';
import type { Execution, TaskSnapshot } from '../shared/contracts.js';
import { createWorkbenchServer } from '../server/http.js';
import { applyChanges, prepareChanges } from '../server/project.js';
import { WorkbenchStore } from '../server/store.js';
import { captureBaseline } from '../server/versioning.js';

function git(root: string, ...args: string[]): string {

    const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null', TEMP: process.env.TEMP, TMP: process.env.TMP
    };

    return execFileSync('git', args, { cwd: root, env, windowsHide: true, encoding: 'utf8' }).trim();
}

function completed(directory: string, saved: string): TaskSnapshot {

    mkdirSync(directory);
    git(directory, 'init', '-q');
    git(directory, 'config', 'user.name', 'Test');
    git(directory, 'config', 'user.email', 'test@example.invalid');
    writeFileSync(join(directory, 'example.txt'), 'old');
    git(directory, 'add', 'example.txt');
    git(directory, 'commit', '-qm', 'base');

    const choice = { id: 'test', revision: 1, provider: 'local', model: 'alpha' };
    const binding: CliBinding = {
        config: {
            id: choice.id, revision: 1, name: '测试', template: 'custom', executable: 'mock',
            versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: [choice]
        },
        verification: {
            provider: choice.provider, model: choice.model, bPassed: true, actualModel: choice.model,
            message: '通过', checkedAt: '2026-12-13', bSession: true
        }
    };

    const store = new WorkbenchStore(saved);
    const task = store.create({ title: '测试', content: '修改示例' }, [binding]);
    const changes = prepareChanges(directory, [{ path: 'example.txt', before: 'old', after: 'new' }], saved);
    const gitBase = captureBaseline(directory, changes, saved);
    const state: Execution = {
        stage: 'code', round: 1, message: '写入', directory, gitBase, changes,
        settings: { planReviewLimit: 1, codeReviewLimit: 1 }, plan: '计划', result: '修改示例',
        reviews: [], feedback: '', authorSession: 'session'
    };

    const running = store.execution(task.id, task.sequence, 'running', state, []);
    applyChanges(directory, changes, saved);
    state.stage = 'done';
    state.message = '完成';

    return store.execution(task.id, running.sequence, 'completed', state, []);
}

async function post(url: string, fields: object, status: number): Promise<unknown> {

    const response = await fetch(url, {
        method: 'POST', headers: { Origin: new URL(url).origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(fields)
    });

    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));

    return body;
}

async function checkActions(url: string, task: TaskSnapshot, directory: string, saved: string): Promise<void> {

    const expectedSequence = task.sequence;
    const base = git(directory, 'rev-parse', 'HEAD');
    const preview = await post(url, { action: 'diff', expectedSequence }, 200) as { diff: string };
    assert.match(preview.diff, /\+new/);

    const commit = { action: 'commit', expectedSequence, message: 'Task edit' };
    await post(url, commit, 400);
    await post(url, { ...commit, confirmed: true, expectedSequence: expectedSequence - 1 }, 409);
    assert.equal(git(directory, 'rev-parse', 'HEAD'), base);
    assert.deepEqual(new WorkbenchStore(saved).get(task.id), task);

    const committed = await post(url, { ...commit, confirmed: true }, 200) as TaskSnapshot;
    const commitId = git(directory, 'rev-parse', 'HEAD');
    assert.notEqual(commitId, base);
    assert.equal(git(directory, 'log', '-1', '--format=%s'), commit.message);
    assert.equal(committed.sequence, expectedSequence + 1);
    assert.ok(committed.execution);
    assert.equal(committed.execution.commitId, commitId);
    assert.deepEqual(new WorkbenchStore(saved).get(task.id), committed);

    const revert = { action: 'revert', expectedSequence: committed.sequence };
    await post(url, { ...revert, confirmed: false }, 400);
    await post(url, { ...revert, confirmed: true, expectedSequence }, 409);
    assert.equal(git(directory, 'rev-parse', 'HEAD'), commitId);

    const reverted = await post(url, { ...revert, confirmed: true }, 200) as TaskSnapshot;
    assert.equal(reverted.sequence, committed.sequence + 1);
    assert.ok(reverted.execution);
    assert.equal(reverted.execution.commitId, commitId);
    assert.equal(reverted.execution.revertId, git(directory, 'rev-parse', 'HEAD'));
    assert.equal(git(directory, 'rev-parse', 'HEAD^'), commitId);
    assert.equal(readFileSync(join(directory, 'example.txt'), 'utf8'), 'old');
    assert.deepEqual(new WorkbenchStore(saved).get(task.id), reverted);
}

async function versionRequests(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'workbench-version-http-'));
    const directory = join(root.path, 'project');
    const saved = join(root.path, 'Saved');
    const task = completed(directory, saved);
    const server = createWorkbenchServer(saved, root.path);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    try {
        const address = server.address();
        assert.ok(address);
        assert.ok(typeof address !== 'string');
        const url = 'http://127.0.0.1:' + address.port + '/api/tasks/' + task.id + '/git';
        await checkActions(url, task, directory, saved);
    } finally {
        await server[Symbol.asyncDispose]();
    }
}

test('Git HTTP actions require confirmation and current sequence, then persist both receipts', versionRequests);
