import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Harness } from './host.mjs';

const isolated = mkdtempDisposableSync(join(tmpdir(), 'awb-host-'));
after(isolated.remove.bind(isolated));
process.env.PATH = isolated.path;
process.env.USERPROFILE = isolated.path;
process.env.APPDATA = isolated.path;
process.env.LOCALAPPDATA = isolated.path;

function makeHost() {

    return new Harness(join(isolated.path, randomUUID()));
}

async function selections() {

    const host = makeHost();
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

}

async function invalidInput() {

    const host = makeHost();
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

function failRegistration() {

    throw new Error('Duplicate route');
}

async function activationFailure() {

    const host = makeHost();
    host.connection.fetch.register = failRegistration;
    await assert.rejects(host.mount(), /Duplicate route/);
    assert.ok(host.domain.bClosed);
    const replacement = new Harness(host.home);
    await replacement.mount();
    await host.unmount();
    await replacement.unmount();
}

async function lifecycle() {

    const host = makeHost();
    await host.mount();
    const other = new Harness(host.home);
    await assert.rejects(other.mount(), /已有工作台/);
    await host.call({ action: 'start' }, 400);
    await host.call({ action: 'restart', data: { confirmed: true } }, 400);
    const cursor = await host.call({ action: 'watch', cursor: { epoch: '', revision: 0, preview: 0 } });
    const waiting = host.call({ action: 'watch', cursor }, 503);
    await host.unmount();
    await waiting;
    await other.mount();
    assert.deepEqual(await other.api('/api/tasks'), []);
    await other.unmount();
}

async function importTasks() {

    const old = makeHost();
    await old.mount();
    const id = randomUUID();
    await old.api('/api/drafts/' + id, 'PUT', { title: '旧草稿', content: 'untouched', choices: [], expectedSequence: 0 });
    await old.unmount();
    const path = join(old.home, 'data', 'agent-workbench', 'Saved');
    const db = join(path, 'Conversations', id, 'task.sqlite');
    const bytes = readFileSync(db);
    const legacy = { action: 'import', path, data: { confirmed: true } };
    const fresh = makeHost();
    await fresh.mount();
    await fresh.call({ ...legacy, data: {} }, 400);
    const empty = join(isolated.path, 'empty');
    mkdirSync(empty);
    await fresh.call({ ...legacy, path: empty }, 400);
    assert.deepEqual(await fresh.call(legacy), { count: 1 });
    await fresh.call(legacy, 409);
    await fresh.unmount();
    await fresh.mount();
    const restored = await fresh.api('/api/tasks/' + id);
    assert.equal(restored.content, 'untouched');
    await fresh.call(legacy, 409);
    assert.deepEqual(readFileSync(db), bytes);
    await fresh.unmount();
}

async function rejectIncompleteImport() {

    const source = makeHost();
    const id = randomUUID();
    const fields = { title: 'Original', content: 'Keep me', choices: [], expectedSequence: 0 };
    const draft = '/api/drafts/' + id;
    await source.mount();
    await source.api(draft, 'PUT', fields);
    await source.unmount();
    const path = join(source.home, 'data', 'agent-workbench', 'Saved');
    const command = { action: 'import', path, data: { confirmed: true } };
    const destination = makeHost();
    await destination.mount();

    try {
        const root = join(destination.home, 'data', 'agent-workbench');
        const before = readdirSync(root).sort();
        const invalid = join(path, 'Conversations', randomUUID());
        mkdirSync(invalid);
        writeFileSync(join(invalid, 'task.sqlite'), 'Not SQLite');
        await destination.call(command, 400);
        assert.deepEqual(await destination.api('/api/tasks'), []);
        assert.deepEqual(readdirSync(root).sort(), before);

        await destination.api(draft, 'PUT', { ...fields, title: 'New work' });
        await destination.call(command, 409);
        const preserved = await destination.api('/api/tasks/' + id);
        assert.equal(preserved.title, 'New work');
    } finally {
        await destination.unmount();
    }
}

function textMessage(role, kind, text) {

    return { role, source: { kind }, content: [{ type: 'text', text }, { type: 'reasoning', text: 'excluded' }] };
}

async function chat() {

    const host = makeHost();
    await host.mount();
    const command = { action: 'chat', sessionId: 'one' };
    await host.call(command, 409);
    const events = [
        { type: 'user/message', data: textMessage('user', 'user', 'hello') },
        { type: 'user/message', data: textMessage('user', 'automation', 'secret') },
        { type: 'assistant/message', data: { message: textMessage('assistant', 'model', 'world') } },
        { type: 'tool/result', data: {} }
    ];
    const session = {
        seq: events.length,
        async readEvents(start, end) {

            return events.slice(start, end);
        }
    };
    host.sessions = new Map([['one', session]]);
    const excerpt = await host.call(command);
    assert.equal(excerpt.summary, 'user · hello\n\nassistant · world');
    assert.deepEqual(excerpt.messages, [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'world' }]);
    assert.deepEqual(await host.api('/api/tasks'), []);
    await host.call({ action: 'memorySave', data: { content: 'x', directory: '' } }, 400);
    await host.call({ action: 'memorySearch', data: { query: 'x', directory: '' } }, 422);
    await host.unmount();
}

class Board {
    created = [];

    isEnabled() {

        return true;
    }

    getTask(agent, id) {

        assert.equal(id, this.item.id);

        return this.item;
    }

    async createTask(agent, data) {

        this.created.push(data);
        this.item = { ...data, id: 'task-1', status: 'pending', revision: 1 };

        return this.item;
    }

    async updateTask(agent, fields) {

        assert.equal(fields.expectedRevision, this.item.revision);
        const next = { ...this.item, revision: this.item.revision + 1 };

        if (fields.action === 'claim') {
            next.ownerId = agent.id;
            next.status = 'in_progress';
        } else if (fields.action === 'edit') {
            next.subject = fields.subject;
            next.description = fields.description;
        } else if (fields.action === 'complete') {
            next.status = 'completed';
        } else {
            assert.fail('unexpected action ' + fields.action);
        }

        this.item = next;

        return next;
    }
}

async function shareToTeam() {

    const host = makeHost();
    const taskId = randomUUID();
    const sessionId = 'leader';
    const data = { confirmed: true };
    const action = { action: 'share', taskId, sessionId, data };
    const input = { title: 'Visible', content: 'PRIVATE', choices: [], expectedSequence: 0 };
    await host.mount();
    const draft = await host.api('/api/drafts/' + taskId, 'PUT', input);
    await host.call(action, 409);
    await host.call({ action: 'select', taskId, sessionId });
    await host.call(action, 409);
    host.agentTeams = new Board();
    host.agents = new Map([[sessionId, { id: sessionId }]]);
    await host.call({ ...action, data: {} }, 400);
    await Promise.all([host.call(action), host.call(action)]);
    assert.equal(host.agentTeams.created.length, 1);
    assert.equal(host.agentTeams.item.ownerId, sessionId);
    assert.ok(!JSON.stringify(host.agentTeams.item).includes('PRIVATE'));
    await host.api('/api/drafts/' + taskId, 'PUT', { ...input, title: 'New', expectedSequence: draft.sequence });
    await new Promise(setImmediate);
    assert.equal(host.agentTeams.item.subject, '[Workbench] New');
    await host.unmount();
    await host.mount();
    await host.call({ action: 'links', sessionId });
    await host.call(action);
    assert.equal(host.agentTeams.created.length, 1);
    host.agentTeams.item.revision += 1;
    await host.call(action, 409);
    await host.unmount();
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

test('Associations survive reload and stay isolated by session', selections);
test('The Host rejects malformed, streaming and non-workbench targets', invalidInput);
test('Failed activation releases the workspace and tolerates host cleanup', activationFailure);
test('Host disposal cancels the feed and releases the exclusive lease', lifecycle);
test('Only approved visible message types can be selected, and reading never creates a task', chat);
test('A one-time verified SQLite import leaves the source unchanged', importTasks);
test('Broken legacy databases leave no partial import and existing drafts block replacement', rejectIncompleteImport);
test('Team sharing is explicit, deduplicated, title-only and revision protected', shareToTeam);
test('Bundle resources match the declared desktop version', packageContents);
