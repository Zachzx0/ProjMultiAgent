import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configureFixture } from './fixture.mjs';
import { Harness } from './host.mjs';

const id = randomUUID();
const taskId = randomUUID();
const sessionId = 'session-local-integration';
const choices = [
    { id, revision: 1, provider: 'mock', model: 'lead' },
    { id, revision: 1, provider: 'mock', model: 'worker', bExecutor: true },
    { id, revision: 1, provider: 'mock', model: 'review' }
];

async function askLead(host, snapshot) {

    const path = '/api/tasks/' + taskId;
    const pending = await host.api(path + '/agents', 'POST', {
        action: 'lead', member: 0, confirmed: true, expectedSequence: snapshot.sequence, text: 'What was delivered?',
    });
    const question = pending.events.at(-1).messages[0];
    assert.deepEqual(pending.chattingAgentIds, [question.agentId]);
    const end = Date.now() + 10000;
    let current = pending;

    while (Date.now() < end) {
        current = await host.api(path);

        if (!current.chattingAgentIds) {
            break;
        }

        await sleep(100);
    }

    const reply = current.events.at(-1).messages.at(-1);
    assert.equal(reply.text, 'Delivered Result A');
    assert.equal(reply.role, 'agent');
    assert.equal(reply.requestId, question.requestId);
    assert.equal(reply.agentId, question.agentId);
    assert.equal(current.status, 'completed');
    assert.deepEqual(current.execution, snapshot.execution);
}

async function changeReadyRole(host) {

    const draft = { title: 'role check', content: 'local fixture', choices };
    let task = await host.api('/api/tasks', 'POST', draft, 201);
    const path = '/api/tasks/' + task.id;
    const end = Date.now() + 12000;

    while (task.status === 'preparing') {
        if (Date.now() >= end) {
            break;
        }

        await sleep(100);
        task = await host.api(path);
    }

    assert.equal(task.status, 'ready', JSON.stringify(task));
    const original = task.bindings[1];
    const route = path + '/agents';
    const data = { action: 'role', member: 1, bExecutor: false, confirmed: true, expectedSequence: task.sequence };
    await host.api(route, 'POST', { ...data, member: 0, bExecutor: true }, 400);
    const reviewed = await host.api(route, 'POST', data);
    assert.equal(reviewed.status, 'ready');
    assert.equal(Boolean(reviewed.bindings[1].bExecutor), false);
    assert.deepEqual(reviewed.bindings[1].verification, original.verification);
    await host.api(route, 'POST', data, 409);
    const restored = await host.api(route, 'POST', { ...data, bExecutor: true, expectedSequence: reviewed.sequence });
    assert.deepEqual(restored.bindings[1], original);
    assert.equal(restored.status, 'ready');
}

async function execute(host) {

    assert.equal((await host.api('/api/health')).version, 2);
    await changeReadyRole(host);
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

    await host.mount();
    const path = '/api/tasks/' + taskId;
    const stopped = await host.api(path);
    assert.equal(stopped.status, 'execution_interrupted');
    assert.equal(stopped.execution.stage, 'plan');
    await sleep(250);
    assert.equal((await host.api(path)).sequence, stopped.sequence);
    await host.api(path + '/execute', 'POST', { action: 'resume', expectedSequence: stopped.sequence });
    let snapshot;

    do {
        snapshot = await host.api(path);

        if (snapshot.status !== 'running') {
            break;
        }

        await sleep(120);
    } while (Date.now() < end);

    assert.equal(snapshot.status, 'completed', JSON.stringify(snapshot));
    assert.equal(snapshot.execution.result, 'Result A');
    assert.equal(snapshot.bindings[1].bExecutor, true);
    await host.unmount();
    await host.mount();
    assert.equal((await host.call({ action: 'links', sessionId })).selected, taskId);
    assert.equal((await host.api('/api/tasks/' + taskId)).sequence, snapshot.sequence);
    await askLead(host, snapshot);
    await host.unmount();
}

async function waitForStop(host, path) {

    const deadline = Date.now() + 30000;
    let snapshot = await host.api(path);

    while (['preparing', 'ready', 'running'].includes(snapshot.status)) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for ' + snapshot.status);
        await sleep(100);
        snapshot = await host.api(path);
    }

    return snapshot;
}

async function continuousReviews(host, root, offset) {

    await host.mount();
    const settings = {
        planReviewLimit: 1, codeReviewLimit: 6, resultReviewLimit: 1,
        bContinuousPlanReview: false, bContinuousCodeReview: false, bContinuousResultReview: true
    };
    assert.deepEqual(await host.api('/api/settings', 'PUT', settings), settings);
    const launch = {
        title: 'continuous review', content: 'local fixture', choices, bExecute: true, directory: '',
        bContinuousPlanReview: true, bContinuousResultReview: false
    };
    await host.api('/api/tasks', 'POST', { ...launch, bContinuousPlanReview: 'false' }, 400);
    const pending = await host.api('/api/tasks', 'POST', launch, 201);
    const path = '/api/tasks/' + pending.id;
    const held = await waitForStop(host, path);
    assert.equal(held.status, 'awaiting_review', held.execution.message);
    assert.equal(held.execution.stage, 'code_review');
    assert.equal(held.execution.round, 1);
    assert.match(held.execution.message, /成果复审达到上限/);
    assert.equal(held.execution.settings.bContinuousResultReview, false);
    assert.equal(held.execution.settings.bContinuousPlanReview, true);

    await host.unmount();
    await host.mount();
    assert.equal((await host.api(path)).sequence, held.sequence);
    const action = { action: 'continue_review', expectedSequence: held.sequence };
    const next = await host.api(path + '/execute', 'POST', action);
    assert.equal(next.execution.round, 2);
    assert.equal(next.execution.settings.bContinuousResultReview, true);
    assert.deepEqual(next.execution.reviews, held.execution.reviews);
    await host.api(path + '/execute', 'POST', action, 409);

    const done = await waitForStop(host, path);
    assert.equal(done.status, 'completed', done.execution.message);
    assert.equal(done.execution.round, 3);
    assert.equal(done.execution.settings.bContinuousCodeReview, false);
    assert.deepEqual(await host.api('/api/settings'), settings);
    const plan = ['lead/plan', 'review/plan_review'];
    const result = ['lead/delegate', 'worker/execute', 'lead/integrate', 'review/code_review'];
    const steps = readFileSync(join(root, 'steps'), 'utf8').trim().split('\n');
    assert.deepEqual(steps.slice(offset), [...plan, ...plan, ...result, ...result, ...result]);
}

async function testIntegration(root) {

    for (const variable of ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'TMP', 'TEMP']) {
        process.env[variable] = root;
    }

    configureFixture(root, id);
    const host = new Harness(root);

    try {
        await host.mount();
        await execute(host);
        const steps = readFileSync(join(root, 'steps'), 'utf8').trim().split('\n');

        const offset = steps.length;

        // Cancellation may happen before the first process has consumed the prompt.
        if (steps.length === 8) {
            assert.equal(steps.shift(), 'lead/plan');
        }

        assert.deepEqual(steps, [
            'lead/plan', 'review/plan_review', 'lead/delegate', 'worker/execute', 'lead/integrate', 'review/code_review',
            'lead/answer'
        ]);

        await continuousReviews(host, root, offset);
    } finally {
        if (host.route) {
            await host.unmount();
        }
    }
}

using directory = mkdtempDisposableSync(join(tmpdir(), 'awb-plugin-'));
await testIntegration(directory.path);
console.log('PASS embedded runtime, stream, host shutdown, manual resume, independent and continuous review, result and Q&A');
