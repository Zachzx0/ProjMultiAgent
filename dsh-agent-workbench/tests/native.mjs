// Run only in an installed Harness Electron runtime with ELECTRON_RUN_AS_NODE=1.
// The Context and domain below are temporary. This does not load a user profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { configureFixture } from './fixture.mjs';

const bundle = process.env.AWB_BUNDLE_ROOT || new URL('../package.json', import.meta.url);
const directory = typeof bundle === 'string' ? pathToFileURL(join(bundle, 'package.json')) : bundle;
const plugin = await import(new URL('./dist/index.js', directory).href);

const base = join(process.env.HARNESS_DIR, 'resources', 'app.asar', 'dsh');
const installed = createRequire(join(base, 'package.json'));
const { Context } = installed('@deepseek-ai/cordis');
const ctx = new Context();
const installation = installed('@deepseek-ai/dsh-storage').default;
const { default: Models, LlmAdapter } = installed('@deepseek-ai/dsh-llm');
const taskId = randomUUID();
const sessionId = 'session-native-test';

async function send(peer, command, status) {

    const transport = ctx.connection.createSharedFetchHandler('/api');
    const request = new Request('http://localhost/api/agent-workbench', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command)
    });
    const response = await transport.fetch(request, peer);
    assert.equal(response.status, status, response.status !== status ? await response.clone().text() : undefined);
    let result = {};

    if (response.ok) {
        result = await response.json();
    }

    return result;
}

class LocalModel extends LlmAdapter {
    async listModels(provider) {

        return [{ provider, id: 'local', name: 'Offline test' }];
    }

    async *stream(options) {

        assert.deepEqual(options.tools, []);
        const input = options.messages[0].content[0].text;
        const proof = /[0-9a-f-]{36}$/.exec(input);
        let text = '';

        if (proof) {
            text = proof[0];
        } else {
            const packet = JSON.parse(input.split('\n').at(-1));
            text = JSON.stringify({
                proof: packet.proof, plan: 'Native plan', result: 'Native result', verdict: 'accept', reason: 'OK'
            });
        }

        yield { type: 'text-delta', text };
        yield { type: 'block-end', block: { type: 'text', text } };
        yield { type: 'finish', reason: { kind: 'stop' } };
    }
}

function nativeEntry(entry) {

    return entry.config.source === 'dsh-native' && entry.config.models.length > 0;
}

async function runModel(owner) {

    const catalog = await send(owner, { action: 'request', path: '/api/cli' }, 200);
    const route = catalog.entries.find(nativeEntry);
    assert.ok(route, JSON.stringify(catalog.entries));
    const choice = { id: route.config.id, revision: 1, provider: 'fixture', model: 'local' };
    const data = { title: 'Offline model', content: 'Test', choices: [choice], bExecute: true, directory: '' };
    let task = await send(owner, { action: 'request', method: 'POST', data, path: '/api/tasks' }, 201);

    for (let i = 0; i < 60 && ['preparing', 'ready', 'running'].includes(task.status); i += 1) {
        await wait(75);
        task = await send(owner, { action: 'request', path: '/api/tasks/' + task.id }, 200);
    }

    assert.equal(task.status, 'completed', JSON.stringify(task).slice(-1600));
    assert.equal(task.execution.result, 'Native result');
    console.log('PASS installed DSH LlmRuntime with isolated offline provider, verification, author and reviews');
}

function buildConsoleProbe(root) {

    const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const source = fileURLToPath(new URL('./ConsoleProbe.cs', import.meta.url));
    const executable = join(root, 'ConsoleProbe.exe');
    execFileSync(compiler, ['/nologo', '/target:exe', `/out:${executable}`, source], { windowsHide: true });

    return executable;
}

async function checkConsoleProbe(owner, executable) {

    const model = { provider: 'local', model: 'probe' };
    const data = {
        executable, id: '', revision: 0, name: 'Console probe', template: 'custom', format: 'json',
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: [], models: [model]
    };
    const request = { action: 'request', method: 'POST' };
    const { config } = await send(owner, { ...request, path: '/api/cli/save', data }, 200);
    const choice = { id: config.id, revision: config.revision, ...model };
    const entry = await send(owner, { ...request, path: '/api/cli/verify', data: { choice } }, 200);

    assert.equal(entry.check.bReady, true, entry.check.message);
    assert.equal(entry.check.version, '1.0');
    const [verification] = entry.verifications;
    assert.equal(verification.bPassed, true, verification.message);

    const calls = readFileSync(`${executable}.log`, 'utf8').trim().split(/\r?\n/);
    assert.deepEqual(calls, ['--version 0', '--help 0', '--model probe 0']);
    console.log('PASS installed DSH ran Windows CLI version, help and verification without a console window');
}

async function checkSubprocess(owner, id) {

    const choice = { id, revision: 1, provider: 'mock', model: 'lead' };
    const data = { title: 'Subprocess', content: 'Test', choices: [choice], bExecute: false, directory: '' };
    let task = await send(owner, { action: 'request', method: 'POST', data, path: '/api/tasks' }, 201);

    for (let i = 0; i < 80 && task.status === 'preparing'; i += 1) {
        await wait(100);
        task = await send(owner, { action: 'request', path: '/api/tasks/' + task.id }, 200);
    }

    assert.equal(task.status, 'ready', JSON.stringify(task).slice(-1600));
    console.log('PASS offline CLI verification with installed DSH subprocess service');

    return task;
}

async function interruptPlanning(owner, loaded, task, root) {

    const path = '/api/tasks/' + task.id + '/execute';
    const data = { action: 'start', expectedSequence: task.sequence, directory: '' };
    await send(owner, { action: 'request', path, method: 'POST', data }, 200);
    const log = join(root, 'plan-pids');
    let pid = 0;

    for (let i = 0; i < 200 && !pid; i += 1) {
        await wait(40);

        if (existsSync(log)) {
            pid = Number(readFileSync(log, 'utf8').trim());
        }
    }

    assert.ok(pid > 0, 'No mock planning process observed');
    assert.ok(process.kill(pid, 0));
    await loaded.dispose();
    assert.throws(process.kill.bind(process, pid, 0), { code: 'ESRCH' });
    console.log('PASS unloading DSH stopped the active offline model process');
}

async function seedPreviousVersion(folder) {

    const links = { valueSchema: z.object({ selected: z.string(), ids: z.array(z.string()) }) };
    const old = await ctx.storageDomain.open({ name: 'local_agent_workbench', version: 1, tables: { links } });
    const key = createHash('sha256').update(folder.toUpperCase()).update('\0').update('legacy').digest('hex');
    await old.table('links').put(key, { selected: taskId, ids: [taskId] });
    await old.close();
}

async function checkUpgrade(owner, root, folder) {

    process.env.DSH_HOME = join(root, 'upgrade');
    const empty = ctx.plugin(plugin, {});
    await empty.await();
    const action = { action: 'import', path: join(folder, 'Saved'), data: { confirmed: true } };
    const imported = await send(owner, action, 200);
    assert.equal(imported.count, 3);
    await empty.dispose();

    const updated = ctx.plugin(plugin, {});
    await updated.await();
    const links = await send(owner, { action: 'links', sessionId: 'legacy' }, 200);
    assert.deepEqual(links, { selected: taskId, ids: [taskId] });
    const restored = await send(owner, { action: 'request', path: '/api/tasks/' + links.selected }, 200);
    assert.equal(restored.title, 'native');
    await send(owner, action, 409);
    await updated.dispose();
    console.log('PASS legacy link table upgrade, three SQLite tasks and one-time import');
}

async function checkHost() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb-native-'));
    const probe = buildConsoleProbe(root.path);
    const id = randomUUID();
    configureFixture(root.path, id);
    process.env.HOME = root.path;
    process.env.DSH_HOME = root.path;
    process.env.USERPROFILE = root.path;
    process.env.LOCALAPPDATA = root.path;
    process.env.APPDATA = root.path;
    process.env.PATH = root.path;
    const command = { action: 'links', sessionId };

    try {
        await ctx.plugin(installation);
        await ctx.plugin(installed('@deepseek-ai/dsh-subprocess-local').default);
        await ctx.plugin(Models);
        ctx.llm.registerAdapter(['fixture'], new LocalModel());
        await ctx.plugin(installed('@deepseek-ai/dsh-storage-json'), { root: root.path });
        await ctx.plugin(installed('@deepseek-ai/dsh-storage-domain'), { backend: 'json' });
        await ctx.plugin(installed('@deepseek-ai/dsh-client-connection'), {});

        const legacy = realpathSync.native(join(root.path, 'data', 'agent-workbench'));
        await seedPreviousVersion(legacy);
        const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } });
        const viewer = ctx.connection.createPeer({ principal: { kind: 'viewer' } });
        const loaded = ctx.plugin(plugin, {});
        await loaded.await();
        await send(viewer, command, 403);
        const tasks = await send(owner, { action: 'request', path: '/api/tasks' }, 200);
        assert.deepEqual(tasks, []);
        await runModel(owner);
        await checkConsoleProbe(owner, probe);
        const verified = await checkSubprocess(owner, id);
        const data = { title: 'native', content: 'smoke', choices: [], expectedSequence: 0 };
        const path = '/api/drafts/' + taskId;
        await send(owner, { action: 'request', path, method: 'PUT', data }, 200);
        assert.deepEqual(await send(owner, command, 200), { ids: [], selected: '' });
        await send(owner, { action: 'select', sessionId, taskId }, 200);
        await interruptPlanning(owner, loaded, verified, root.path);

        await send(owner, command, 404);
        const again = ctx.plugin(plugin, {});
        await again.await();
        assert.deepEqual(await send(owner, command, 200), { ids: [taskId], selected: taskId });
        const restored = await send(owner, { action: 'request', path: '/api/tasks/' + taskId }, 200);
        assert.equal(restored.title, 'native');
        const interrupted = await send(owner, { action: 'request', path: '/api/tasks/' + verified.id }, 200);
        assert.equal(interrupted.status, 'execution_interrupted');
        assert.equal(interrupted.execution.stage, 'plan');
        await again.dispose();
        await checkUpgrade(owner, root.path, legacy);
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

    globalThis.window = { cancelAnimationFrame: empty, __ModuleLoader__: { load } };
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

    createRequire(directory)('./dist/client.js');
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

function checkMarket() {

    const { parseMarketIndex, marketInstallTarget } = installed('@deepseek-ai/dsh-plugin-market-index');
    const expected = JSON.parse(readFileSync(directory, 'utf8'));
    const preview = new URL('../dist/market-index.preview.json', import.meta.url);
    const parsed = parseMarketIndex(JSON.parse(readFileSync(preview, 'utf8')), preview.href);
    const entry = parsed.plugins[0];
    const release = entry.versions[0];
    assert.equal(release.engines.dsh, expected.engines.dsh);
    assert.equal(marketInstallTarget(entry.name, release).spec, expected.name + '@' + expected.version);
    console.log('PASS installed DSH market index parser on the local preview');
}

checkMarket();
await checkHost();
checkSlots();
