// Run only in an installed Harness Electron runtime with ELECTRON_RUN_AS_NODE=1.
// The Context and domain below are temporary. This does not load a user profile.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as plugin from '../dist/index.js';

const base = join(process.env.HARNESS_DIR, 'resources', 'app.asar', 'dsh');
const installed = createRequire(join(base, 'package.json'));
const { Context } = installed('@deepseek-ai/cordis');
const ctx = new Context();
const installation = installed('@deepseek-ai/dsh-storage').default;
const taskId = randomUUID();
const sessionId = 'session-native-test';

async function send(peer, command, status) {

    const transport = ctx.connection.createSharedFetchHandler('/api');
    const request = new Request('http://localhost/api/agent-workbench', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command)
    });
    const response = await transport.fetch(request, peer);
    assert.equal(response.status, status);
    let result = {};

    if (response.ok) {
        result = await response.json();
    }

    return result;
}

async function checkHost() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb-native-'));
    const command = { action: 'links', sessionId };

    try {
        await ctx.plugin(installation);
        await ctx.plugin(installed('@deepseek-ai/dsh-storage-json'), { root: root.path });
        await ctx.plugin(installed('@deepseek-ai/dsh-storage-domain'), { backend: 'json' });
        await ctx.plugin(installed('@deepseek-ai/dsh-client-connection'), {});

        const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } });
        const viewer = ctx.connection.createPeer({ principal: { kind: 'viewer' } });
        const loaded = ctx.plugin(plugin, {});
        await loaded.await();
        await send(viewer, command, 403);
        const location = await send(owner, { action: 'location' }, 200);
        assert.match(location.root, /agent-workbench$/);
        assert.deepEqual(await send(owner, command, 200), { ids: [], selected: '' });
        await send(owner, { action: 'select', sessionId, taskId }, 200);
        await loaded.dispose();

        await send(owner, command, 404);
        const again = ctx.plugin(plugin, {});
        await again.await();
        assert.deepEqual(await send(owner, command, 200), { ids: [taskId], selected: taskId });
        await again.dispose();
        console.log('PASS installed Cordis, owner-only Connection, persistent domain, unload and reload');
    } finally {
        await ctx.fiber.dispose();
    }
}

let moduleApi;

function load(entry) {

    moduleApi = entry.factory(createRequire(import.meta.url));
}

function empty() {

}

function subscribe() {

    return empty;
}

function translate(key) {

    return key;
}

function bind() {

    return translate;
}

function checkSlots() {

    globalThis.window = { __ModuleLoader__: { load } };
    installed('@deepseek-ai/dsh-client-ui-slots/client');
    const slots = new moduleApi.SlotCore();
    const definitions = {
        main: { kind: 'keyed', scope: 'root' },
        'sidebar.panellist': { kind: 'list', scope: 'root' },
        'conversation.view': { kind: 'list', scope: 'session' },
        'conversation.input.left': { kind: 'list', scope: 'session' },
        'conversation.session.header.actions': { kind: 'list', scope: 'session' },
        'plugins.bundle.config': { kind: 'keyed', scope: 'root' }
    };

    const remove = slots.register({ name: 'root', children: definitions }, empty);
    const cleanups = [];
    const client = {
        slots: {
            inject(name, setup) {

                cleanups.push(setup());
            },

            register: slots.register.bind(slots)
        },
        locale: { bind, register: subscribe },
        layout: { panelInfo: { subscribe } },
        inject: empty,

        effect(setup) {

            cleanups.push(setup());
        }
    };

    createRequire(import.meta.url)('../dist/client.js');
    moduleApi.apply(client);

    for (const name of Object.keys(definitions)) {
        assert.equal(slots.entries(name).length, 1, name);
    }

    while (cleanups.length) {
        cleanups.pop()();
    }

    for (const name of Object.keys(definitions)) {
        assert.equal(slots.entries(name).length, 0, name);
    }

    remove();
    console.log('PASS installed SlotCore, six declared fixture slots and cleanup');
}

await checkHost();
checkSlots();
