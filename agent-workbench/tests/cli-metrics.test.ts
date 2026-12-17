import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeOutput } from '../server/cli/decode.js';
import { CallMeter } from '../server/cli/metrics.js';
import { runCli } from '../server/cli/runner.js';

function claudeUsage(): void {

    const meter = new CallMeter('claude');
    const usage = { input_tokens: 7, cache_read_input_tokens: 8, cache_creation_input_tokens: 2, output_tokens: 0 };
    const source = JSON.stringify({ result: 'ok', type: 'result', usage, total_cost_usd: 0.01 });
    decodeOutput('claude', source, meter);

    assert.deepEqual(meter.metrics, { inputTokens: 17, outputTokens: 0, cachedTokens: 8, costUsd: 0.01 });
}

function missingUsage(): void {

    const meter = new CallMeter('claude');
    const usage = { input_tokens: '42', output_tokens: -1, cache_read_input_tokens: 1.5 };
    const result = JSON.stringify({ usage: { input_tokens: 99 } });
    decodeOutput('claude', JSON.stringify({ result, usage, total_cost_usd: null }), meter);
    assert.deepEqual(meter.metrics, {});

    const plain = new CallMeter('json');
    decodeOutput('json', JSON.stringify({ result, usage: { input_tokens: 15 } }), plain);
    assert.deepEqual(plain.metrics, {});
}

async function taskMetrics(): Promise<void> {

    using root = mkdtempDisposableSync(join(tmpdir(), 'cli-meter-'));
    const folder = join(root.path, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    const executable = join(root.path, 'fixture.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\bin" %*');

    const script = [
        "require('node:fs').readFileSync(0);",
        "console.error('diagnostic');",
        "console.log('\\n' + JSON.stringify({type:'thread.started',thread_id:'s',model:'mock'}));",
        "console.log(JSON.stringify({type:'item.started',item:{type:'command_execution'}}));",
        "console.log(JSON.stringify({type:'item.completed',item:{type:'command_execution'}}));",
        "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:' '}}));",
        "const reply = JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'ok'}});",
        "process.stdout.write(reply.slice(0, 8));",
        "setTimeout(console.log, 100, reply.slice(8));",
        "const usage = {input_tokens:23,output_tokens:5,cached_input_tokens:0};",
        "setTimeout(console.log, 200, JSON.stringify({type:'turn.completed',usage}));"
    ];

    writeFileSync(join(folder, 'bin'), script.join('\n'));
    const model = { provider: 'fixture', model: 'mock' };
    const config = {
        id: '', revision: 0, template: 'custom', name: 'Fixture', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], format: 'codex',
        runArgs: ['run', '--model', '{model}'], resumeArgs: [], models: [model]
    };
    const signal = new AbortController().signal;
    const probe = await runCli(config, model, root.path, 'probe', '', signal);
    assert.deepEqual(probe, { sessionId: 's', actualModel: 'mock', text: 'ok' });

    const result = await runCli(config, model, root.path, 'task', '', signal, undefined, { bTaskTurn: true });
    assert.ok(result.metrics);
    const { spawnMs, firstOutputMs, elapsedMs, ...usage } = result.metrics;

    assert.ok(spawnMs !== undefined);
    assert.ok(firstOutputMs !== undefined);
    assert.ok(elapsedMs !== undefined);
    assert.ok(firstOutputMs >= spawnMs + 80);
    assert.ok(elapsedMs >= firstOutputMs);
    assert.deepEqual(usage, { inputTokens: 23, outputTokens: 5, cachedTokens: 0, toolCalls: 1 });
}

test('Claude 输入含读写缓存，保留零值和费用', claudeUsage);
test('缺失或非法用量保持未知，不从正文提取统计', missingUsage);
test('仅任务调用上报，首个完整正文事件排除诊断、会话和工具消息', taskMetrics);
