import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { failureMessage } from '../server/cli/assessment.js';
import { processes, type SubprocessService } from '../server/cli/managed.js';
import { launchProject } from '../server/cli/process.js';

type Spec = Parameters<SubprocessService['spawn']>[0];

class Provider implements SubprocessService {
    public readonly command = Promise.withResolvers<{ exitCode: number }>();

    public readonly range = Promise.withResolvers<boolean>();

    public readonly controller = new AbortController();

    public readonly output: Buffer[] = [];

    public readonly stdin = new PassThrough();

    public readonly stdout = new PassThrough();

    public readonly stderr = new PassThrough();

    public spec?: Spec;

    public stops = 0;

    public waits = 0;

    public spawn(spec: Spec) {

        this.spec = spec;

        return {
            stdin: this.stdin, stdout: this.stdout, stderr: this.stderr, done: this.command.promise,
            terminate: this.terminate.bind(this), waitForExit: this.waitForExit.bind(this)
        };
    }

    public run(timeoutMs = 0): Promise<void> {

        return processes.run(this, launchProject, process.execPath, ['fixture.js'], tmpdir(), this.controller.signal,
            this.collect.bind(this), timeoutMs, false);
    }

    private collect(chunk: Buffer): void {

        this.output.push(chunk);
    }

    private terminate(): void {

        this.stops += 1;
    }

    private waitForExit(signal: AbortSignal): Promise<boolean> {

        signal.throwIfAborted();
        this.waits += 1;

        return this.range.promise;
    }
}

async function normalExit(): Promise<void> {

    const service = new Provider();
    const pending = service.run();
    assert.ok(service.spec);
    assert.deepEqual(service.spec.argv, [process.execPath, 'fixture.js']);
    assert.deepEqual(service.spec.stdio, { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
    assert.equal(service.spec.cwd, tmpdir());
    assert.equal(service.spec.graceMs, 2000);

    for (const [key, value] of Object.entries(service.spec.env)) {
        if (key.toUpperCase() === 'PATH') {
            assert.equal(value, process.env.PATH);
        } else if (value !== undefined) {
            assert.ok(['CI', 'NO_COLOR', 'npm_config_update_notifier', 'ELECTRON_RUN_AS_NODE'].includes(key));
        }
    }

    service.stdout.write('完成');
    service.command.resolve({ exitCode: 0 });
    await setImmediate();
    assert.equal(service.stops, 1);
    assert.equal(service.waits, 1);
    assert.equal(service.stdout.destroyed, false);
    service.range.resolve(true);
    await pending;
    assert.equal(service.stdout.destroyed, true);
    assert.equal(Buffer.concat(service.output).toString(), '完成');
}

async function delayedCleanup(): Promise<void> {

    const service = new Provider();
    const pending = service.run(25);
    service.stdout.write('1.0');
    service.command.resolve({ exitCode: 0 });
    await delay(60);
    service.range.resolve(true);
    await pending;
    assert.equal(service.stops, 1);
    assert.equal(service.waits, 1);
    assert.equal(Buffer.concat(service.output).toString(), '1.0');
}

async function stalledCommand(): Promise<void> {

    const service = new Provider();
    const pending = assert.rejects(service.run(25), /CLI 运行超时（总时限 25 毫秒/);
    service.stdout.write('1.0');
    service.range.resolve(true);
    await pending;
    assert.equal(service.stops, 1);
    assert.equal(service.waits, 1);
}

async function cancelDuringCleanup(): Promise<void> {

    const service = new Provider();
    const pending = assert.rejects(service.run(1000), /CLI 已取消/);
    service.command.resolve({ exitCode: 0 });
    await setImmediate();
    service.controller.abort();
    service.range.resolve(true);
    await pending;
    assert.equal(service.stops, 1);
}

async function cancelBeforeExit(): Promise<void> {

    const service = new Provider();
    const pending = assert.rejects(service.run(), /CLI 已取消/);
    service.controller.abort();
    assert.equal(service.stops, 1);
    service.range.resolve(true);
    await pending;
    service.command.reject(new Error('晚到的启动失败'));
    await setImmediate();
    assert.equal(service.stops, 1);
    assert.equal(service.waits, 1);
}

async function unknownExit(): Promise<void> {

    const service = new Provider();
    const pending = service.run().catch(failureMessage);
    service.controller.abort();
    service.range.reject(new Error('无法观察进程'));
    assert.equal(await pending, 'CLI 宿主无法确认子进程已退出，请检查是否仍有进程在运行。');
    assert.equal(service.stderr.destroyed, true);
}

async function timeout(): Promise<void> {

    const service = new Provider();
    const pending = service.run().catch(failureMessage);
    service.command.resolve({ exitCode: 0 });
    service.range.resolve(false);
    assert.equal(await pending, 'CLI 等待宿主子进程退出超时，请检查是否仍有进程在运行。');
    assert.equal(service.stops, 1);
}

async function failedLaunch(): Promise<void> {

    const service = new Provider();
    const pending = assert.rejects(service.run(), /CLI 启动被拒绝/);
    service.command.reject(Object.assign(new Error('启动失败'), { code: 'EACCES' }));
    service.range.resolve(true);
    await pending;
    assert.equal(service.stops, 1);
}

test('宿主主命令正常完成后继续等待整个进程范围结束，保留输出和环境限制', normalExit);
test('主命令已退出时，宿主回收耗时不触发命令运行超时', delayedCleanup);
test('主命令只有输出但没有退出时仍按原时限停止', stalledCommand);
test('主命令已退出后仍可取消等待，不重复终止', cancelDuringCleanup);
test('取消时只终止一次，忽略迟到的主命令结果', cancelBeforeExit);
test('宿主无法观测进程退出时请求仍能结束', unknownExit);
test('宿主进程未全部退出时不能把主命令成功当作完成', timeout);
test('宿主启动失败保留权限错误且释放进程', failedLaunch);
