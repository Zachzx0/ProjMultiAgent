import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TaskAcp } from '../server/cli/acp.js';
import { SampleDirectory } from '../server/cli/workspace.js';
import { performTurn } from '../server/turn.js';
import { advanceReview } from '../server/workflow.js';
import type { TurnUsage } from '../shared/contracts.js';
import { calls, prepare } from './acp-fixture.js';

function processStarted(method: string): boolean {

    return     method === 'initialize'
           ||  method === 'cli'
           ||  method.startsWith('resume ');
}

function report(mode: string, trial: number, root: string, usage: TurnUsage[], elapsedMs: number, revisions: number) {

    const starts = calls(root).filter(processStarted).length;
    const firstOutputMs: number[] = [];
    const bAcp = mode === 'codebuddy-acp';
    let materialBytes = 0;
    let reused = 0;
    let deltas = 0;

    for (const call of usage) {
        assert.equal(call.transport, bAcp ? 'acp' : 'cli');
        assert.equal(call.inputTokens, undefined);
        assert.equal(call.outputTokens, undefined);
        assert.equal(call.cachedTokens, undefined);
        assert.equal(call.costUsd, undefined);
        assert.ok(call.firstOutputMs !== undefined);
        firstOutputMs.push(call.firstOutputMs);
        materialBytes += call.materialBytes;
        reused += Number(call.bReused);
        deltas += Number(call.bDelta);
    }

    assert.equal(usage.length, 6);
    assert.equal(revisions, 1);
    assert.equal(deltas, mode === 'baseline' ? 0 : 2);
    assert.equal(starts, bAcp ? 2 : 6);
    assert.equal(reused, 6 - starts);
    console.log('模拟通信', JSON.stringify({ mode, trial, materialBytes, starts, reused, elapsedMs, firstOutputMs, revisions }));

    return materialBytes;
}

async function run(mode: string, trial: number) {

    if (mode === 'default') {
        delete process.env.AWB_COMMUNICATION;
    } else {
        process.env.AWB_COMMUNICATION = mode;
    }

    await using root = new SampleDirectory('communication');
    await using acp = new TaskAcp();
    const turn: Parameters<typeof performTurn>[0] = prepare(root.path, acp, 'sorting');
    turn.requirement.content = '将 2 1 2 按数值升序排列，保留重复值。'.repeat(400);
    const { state } = turn;
    const signal = AbortSignal.timeout(30000);
    const usage: TurnUsage[] = [];
    let revisions = 0;
    const start = performance.now();

    for (const stage of ['plan', 'plan_review', 'plan', 'plan_review', 'code', 'code_review']) {
        assert.equal(state.stage, stage);
        const result = await performTurn(turn, signal);
        assert.ok(result.message.calls);
        usage.push(...result.message.calls);

        if (result.review) {
            if (result.review.verdict === 'revise') {
                assert.equal(result.review.reason, '遗漏保留重复值');
                revisions += 1;
            }

            advanceReview(state, result.review, 1);
        } else {
            assert.ok(result.receipt);
            turn.previous = result.receipt;
        }
    }

    const elapsedMs = Math.round(performance.now() - start);
    assert.equal(state.stage, 'done');
    assert.equal(state.result, '1 2 2');
    const bytes = report(mode, trial, root.path, usage, elapsedMs, revisions);

    return { bytes, delivery: { plan: state.plan, result: state.result } };
}

async function compareCommunication(): Promise<void> {

    const previous = process.env;
    process.env = { ...previous };

    try {
        for (const trial of [1, 2]) {
            const baseline = await run('baseline', trial);
            const compact = await run('default', trial);
            const acp = await run('codebuddy-acp', trial);
            assert.deepEqual(compact.delivery, baseline.delivery);
            assert.deepEqual(acp.delivery, baseline.delivery);
            assert.ok(compact.bytes < baseline.bytes);
            assert.equal(acp.bytes, compact.bytes);
        }
    } finally {
        process.env = previous;
    }
}

test('同一模拟任务比较三种通信方式，复审能指出遗漏且交付一致', compareCommunication);
