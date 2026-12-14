import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { SilenceWatch } from '../server/cli/silence.js';
import { ChangeFeed } from '../server/events.js';
import { ExecutionOutput } from '../server/output.js';
import type { CliBinding } from '../shared/cli.js';
import type { LiveOutput, ModelReminder } from '../shared/contracts.js';

const minute = 60000;
const limits = { totalMs: 0, idleMs: 0 };
const binding: CliBinding = {
    config: {
        id: 'fixture', template: 'custom', revision: 0, name: '测试', executable: 'fake',
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'json', models: []
    },
    verification: {
        provider: 'test', model: 'model', actualModel: '', bPassed: true, bSession: true, checkedAt: '', message: ''
    }
};

class StreamClient extends EventEmitter {
    public readonly reminders: ModelReminder[][] = [];

    public readonly outputs: LiveOutput[] = [];

    public writeHead(): void {

    }

    public write(data: string): boolean {

        const [event, body] = data.split('\ndata: ');

        if (event === 'event: reminders') {
            this.reminders.push(JSON.parse(body));
        } else if (event === 'event: output') {
            this.outputs.push(JSON.parse(body));
        }

        return true;
    }

    public [Symbol.dispose](): void {

        this.emit('close');
    }
}

function thresholds(context: TestContext): void {

    const clock = context.mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'] });
    const notices: number[] = [];
    using watch = new SilenceWatch('主办', { onReminder: notices.push.bind(notices) });

    clock.tick(9 * minute);
    watch.activity();
    const expected: number[] = [];

    for (const minutes of [10, 30, 60, 120]) {
        clock.tick((9 + minutes) * minute - Date.now() - 1);
        assert.deepEqual(notices, expected);
        clock.tick(1);
        expected.push(minutes);
        assert.deepEqual(notices, expected);
    }

    clock.tick(240 * minute);
    assert.deepEqual(notices, expected);
    watch.activity();
    assert.deepEqual(notices, [...expected, 0]);
    clock.tick(10 * minute);
    assert.deepEqual(notices, [...expected, 0, 10]);
}

function parallelMembers(context: TestContext, feed: ChangeFeed): void {

    const clock = context.mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'] });
    const output = new ExecutionOutput('task');
    const controller = new AbortController();
    using stream = new StreamClient();
    output.subscribe(stream as unknown as ServerResponse);
    using client = new StreamClient();
    const authorNotice = { taskId: 'task', name: '主办', minutes: 10 };
    const reviewNotice = { taskId: 'task', name: '复审', minutes: 10 };

    {
        using author = output.model(0, binding, controller.signal, limits);
        using first = new SilenceWatch('主办', author.monitoring());
        clock.tick(5 * minute);
        using review = output.model(1, { ...binding, agentId: 'review' }, controller.signal, limits);
        using second = new SilenceWatch('复审', review.monitoring());
        clock.tick(5 * minute);
        feed.subscribe(client as unknown as ServerResponse);
        assert.deepEqual(client.reminders, [[authorNotice]]);
        clock.tick(5 * minute);
        assert.deepEqual(client.reminders.at(-1), [authorNotice, reviewNotice]);

        first.activity();
        clock.tick(60);
        assert.deepEqual(client.reminders.at(-1), [reviewNotice]);
        const latest = stream.outputs.at(-1);
        assert.ok(latest);
        const [firstEntry, secondEntry] = latest.entries;
        assert.ok(firstEntry.timing);
        assert.ok(secondEntry.timing);
        assert.equal(firstEntry.timing.reminderMinutes, undefined);
        assert.equal(secondEntry.timing.reminderMinutes, 10);
        controller.abort();
    }

    assert.deepEqual(client.reminders.at(-1), []);
    const count = client.reminders.length;
    clock.tick(180 * minute);
    assert.equal(client.reminders.length, count);
}

function reconnect(context: TestContext): void {

    const feed = new ChangeFeed();
    ChangeFeed.requests.run(feed, parallelMembers, context, feed);
}

function verification(context: TestContext): void {

    const clock = context.mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'] });
    const output = new ExecutionOutput('verify');
    using client = new StreamClient();
    output.subscribe(client as unknown as ServerResponse);

    {
        using preview = output.verification(limits);
        using watch = new SilenceWatch('验证', preview.monitoring());
        clock.tick(minute);
        preview.collect(Buffer.from(JSON.stringify({ text: JSON.stringify({ result: '校验码' }) })), false);
        watch.activity();
        clock.tick(60);
        clock.tick(10 * minute - 60);
        const active = client.outputs.at(-1);
        assert.ok(active);
        assert.deepEqual(active.entries, [{
            name: '模型验证', text: '',
            timing: { ...limits, startedAt: 0, lastActivityAt: minute, reminderMinutes: 10 }
        }]);
    }

    clock.tick(60);
    const finished = client.outputs.at(-1);
    assert.ok(finished);
    assert.deepEqual(finished.entries[0].timing, {
        ...limits, startedAt: 0, lastActivityAt: minute, finishedAt: 11 * minute
    });
    const count = client.outputs.length;
    clock.tick(180 * minute);
    assert.equal(client.outputs.length, count);
    assert.doesNotMatch(JSON.stringify(client.outputs), /校验码/);
}

test('连续静默仅提醒四次，两小时后继续等待，首档前和末档后的输出都能重新计时', thresholds);
test('两个成员独立计时，重连可见已有提醒，取消后清除且不再提醒', reconnect);
test('验证流只展示计时与提醒，完成后移除提醒并停止计时', verification);
