import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { CliService } from '../server/cli/service.js';
import { WorkbenchRuntime } from '../server/runtime.js';
import { WorkbenchStore } from '../server/store.js';
import { initialExecution } from '../server/workflow.js';
import type { CliBinding } from '../shared/cli.js';
import type { TaskSnapshot } from '../shared/contracts.js';

const prefix = join(tmpdir(), 'workbench-runtime-');
const draft = { title: '运行时测试', content: '仅本地模拟' };
const choice = { id: 'one', revision: 1, provider: 'local', model: 'alpha' };
const binding: CliBinding = {
    config: {
        id: choice.id, revision: 1, name: '测试入口', template: 'custom', executable: 'mock',
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: [choice]
    },
    verification: {
        provider: choice.provider, model: choice.model, bPassed: true, actualModel: choice.model,
        message: '通过', checkedAt: '2026-12-13', bSession: true
    }
};

class SlowCli extends CliService {
    public started = 0;

    public stopped = 0;

    public override async initialize(signal: AbortSignal): Promise<void> {

        await this.waitForShutdown(signal);
    }

    public override async handle(_path: string, _data: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {

        await this.waitForShutdown(signal);
        signal.throwIfAborted();

        return {};
    }

    public override async bindings(_input: unknown, signal: AbortSignal): Promise<CliBinding[]> {

        await this.waitForShutdown(signal);
        signal.throwIfAborted();

        return [binding];
    }

    public override async prepareBinding(input: CliBinding, signal: AbortSignal): Promise<CliBinding> {

        await this.waitForShutdown(signal);
        signal.throwIfAborted();

        return input;
    }

    private async waitForShutdown(signal: AbortSignal): Promise<void> {

        this.started += 1;

        try {
            await delay(10000, undefined, { signal });
        } catch {
            assert.equal(signal.aborted, true);
        }

        await setImmediate();
        this.stopped += 1;
    }
}

function createCli(root: string, store: WorkbenchStore): SlowCli {

    mkdirSync(join(root, 'Core'), { recursive: true });
    writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));

    return new SlowCli(root, store);
}

class TestHost {
    public readonly store: WorkbenchStore;

    public readonly cli: SlowCli;

    public readonly runtime: WorkbenchRuntime;

    public readonly events: string[] = [];

    public readonly outputs: string[] = [];

    public constructor(root: string) {

        this.store = new WorkbenchStore(root);
        this.cli = createCli(root, this.store);
        this.runtime = new WorkbenchRuntime(root, this.service.bind(this));
        this.runtime.start();
    }

    public async [Symbol.asyncDispose](): Promise<void> {

        await this.runtime.dispose();
    }

    public observe(event: string, data: unknown): void {

        this.events.push(event);

        if (event === 'change') {
            const { id } = data as TaskSnapshot;
            this.runtime.subscribe('/api/tasks/' + id + '/stream', this.output.bind(this));
        }
    }

    private output(event: string): void {

        this.outputs.push(event);
    }

    private service(): CliService {

        return this.cli;
    }
}

async function disposeJobs(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using host = new TestHost(root.path);
    const { runtime, store, cli } = host;
    runtime.start();
    const disconnect = runtime.subscribe('/api/events', host.observe.bind(host));
    const result = await runtime.request('POST', '/api/tasks', { ...draft, choices: [choice], bExecute: true });
    assert.equal(result.status, 201);
    assert.deepEqual(host.events, ['ready', 'change']);
    assert.deepEqual(host.outputs, ['output']);
    disconnect();

    const preparing = result.body as TaskSnapshot;
    const task = store.create(draft, [binding]);
    const path = '/api/tasks/' + task.id;
    const start = { expectedSequence: task.sequence, action: 'start' };
    const running = (await runtime.request('POST', path + '/execute', start)).body as TaskSnapshot;
    const chat = { expectedSequence: running.sequence, member: 0, action: 'chat', text: '进展如何', confirmed: true };
    await runtime.request('POST', path + '/agents', chat);
    const pending = assert.rejects(runtime.request('POST', '/api/cli/verify'), { name: 'AbortError' });
    await setImmediate();

    assert.equal(runtime.bBusy, true);
    assert.equal(cli.started, 5);
    const stopping = runtime.dispose();
    assert.equal(runtime.dispose(), stopping);
    await stopping;
    assert.equal(cli.stopped, 5);
    await pending;

    assert.equal(runtime.bBusy, false);
    assert.deepEqual(host.events, ['ready', 'change']);
    assert.equal(host.outputs.at(-1), 'end');
    assert.equal(store.get(preparing.id).status, 'interrupted');
    const stopped = store.get(task.id);
    assert.equal(stopped.status, 'execution_interrupted');
    assert.match(JSON.stringify(stopped.events), /对话已取消/);
    await assert.rejects(runtime.request('GET', path), { status: 409 });

    await using reopened = new TestHost(root.path);
    assert.deepEqual((await reopened.runtime.request('GET', path)).body, stopped);
    assert.equal(reopened.runtime.bBusy, false);
    assert.equal(reopened.cli.started, 1);
}

async function crashRecovery(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const store = new WorkbenchStore(root.path);
    const preparing = store.submit('', { ...draft, expectedSequence: 0 }, [choice]);
    const ready = store.create(draft, [binding]);
    const state = initialExecution('', store.readSettings());
    store.execution(ready.id, ready.sequence, 'running', state, []);

    await using host = new TestHost(root.path);
    assert.equal(store.get(preparing.id).status, 'interrupted');
    assert.equal(store.get(ready.id).status, 'execution_interrupted');
    assert.equal(host.runtime.bBusy, false);
    host.runtime.subscribe('/api/tasks/' + ready.id + '/stream', host.observe.bind(host));
    assert.deepEqual(host.events, ['end']);
    await setImmediate();
    assert.equal(host.cli.started, 1);
}

async function isolation(): Promise<void> {

    using first = mkdtempDisposableSync(prefix);
    using second = mkdtempDisposableSync(prefix);
    await using left = new TestHost(first.path);
    await using right = new TestHost(second.path);
    right.runtime.subscribe('/api/events', right.observe.bind(right));
    await left.runtime.request('POST', '/api/tasks', draft);
    await left.runtime.dispose();
    assert.deepEqual((await right.runtime.request('GET', '/api/tasks')).body, []);
    assert.deepEqual(right.events, ['ready']);
    assert.equal(right.cli.stopped, 0);
    await assert.rejects(right.runtime.request('GET', '/api/unknown'), { status: 404 });
    await assert.rejects(right.runtime.request('POST', '/api/tasks', { content: '文'.repeat(120000) }), { status: 413 });
}

test('宿主卸载等待初始化、验证、执行和单独对话停止，保存后重开不续跑', disposeJobs);
test('首次打开将意外退出的任务标为中断，未运行任务的预览直接结束', crashRecovery);
test('独立宿主不共享状态、订阅和取消信号，直接调用保留输入限制', isolation);
