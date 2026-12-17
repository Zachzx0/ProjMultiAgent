import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TaskEvent, TurnUsage } from '../shared/contracts.js';
import { usageTable } from '../shared/usage.js';

const call: TurnUsage = {
    stage: 'plan', duty: 'lead', round: 1, repairRound: 0, transport: 'cli', bReused: false, bDelta: false,
    materialBytes: 20, startedAt: 1000, elapsedMs: 100, firstOutputMs: 40, spawnMs: 10,
    inputTokens: 10, outputTokens: 0, cachedTokens: 5, costUsd: 0.1, toolCalls: 0
};

function saved(...calls: TurnUsage[]): TaskEvent {

    return {
        sequence: 1, createdAt: '', kind: 'execution', text: '',
        messages: [{ role: 'assistant', text: '', calls }]
    };
}

function label(key: string): string {

    return key;
}

function currentRun(): void {

    const edit = { ...saved(), kind: 'edited', messages: [{ role: 'user', text: '' }] };
    assert.deepEqual(usageTable([saved(call), edit]), []);
    assert.deepEqual(usageTable([{ ...saved(), messages: undefined }]), []);

    const review = {
        ...call, stage: 'plan_review', startedAt: 1200, transport: 'acp', bReused: true, bDelta: true,
        firstOutputMs: 10, spawnMs: undefined
    };
    const events = [saved(call), edit, saved(call), saved(review), saved({ ...review, startedAt: 1170 })];
    const rows = usageTable(events, label);
    const data = Object.fromEntries(rows.map(valuesByStage));

    assert.deepEqual(rows[0], ['wbUsageMetric', 'wbUsageTotal', 'wbStage_plan', 'wbStage_plan_review']);
    assert.deepEqual(data.wbUsageSpan, ['300', '100', '130']);
    assert.deepEqual(data.wbUsageFirst, ['20', '40', '10']);
    assert.deepEqual(data.wbUsageColdFirst, ['40', '40', 'wbUsageUnknown']);
    assert.deepEqual(data.wbUsageWarmFirst, ['10', 'wbUsageUnknown', '10']);
    assert.deepEqual(data.wbUsageSpawn, ['10', '10', 'wbUsageUnknown']);
    assert.deepEqual(data.wbUsageCold, ['1 / 2', '1 / 0', '0 / 2']);
    assert.deepEqual(data.wbUsageDelta, ['2', '0', '2']);
    assert.deepEqual(data.wbUsageCost, ['0.3', '0.1', '0.2']);
    assert.deepEqual(data.wbUsageBytes, ['60', '20', '40']);
}

function valuesByStage([key, ...values]: string[]): [string, string[]] {

    return [key, values];
}

function partialMetrics(): void {

    const partial = { ...call, stage: 'code', elapsedMs: undefined, inputTokens: undefined, costUsd: undefined };
    const rows = usageTable([saved(call, partial)], label);
    const data = Object.fromEntries(rows.map(valuesByStage));

    assert.deepEqual(data.wbUsageInput, ['wbUsageUnknown', '10', 'wbUsageUnknown']);
    assert.deepEqual(data.wbUsageCost, ['wbUsageUnknown', '0.1', 'wbUsageUnknown']);
    assert.deepEqual(data.wbUsageSpan, ['wbUsageUnknown', '100', 'wbUsageUnknown']);
    assert.deepEqual(data.wbUsageCached, ['10', '5', '5']);
    assert.deepEqual(data.wbUsageOutput, ['0', '0', '0']);
    assert.deepEqual(data.wbUsageTools, ['0', '0', '0']);
}

function revisions(): void {

    const revised = { ...call, stage: 'code', round: 2 };
    const review = { ...revised, stage: 'code_review' };
    const repair = { ...revised, repairRound: 1 };
    const rows = usageTable([saved(revised, revised), saved(review), saved(review), saved(repair)], label);
    const data = Object.fromEntries(rows.map(valuesByStage));

    assert.deepEqual(data.wbUsageCalls, ['5', '3', '2']);
    assert.deepEqual(data.wbUsageRevisions, ['2', '2', '1']);
    assert.deepEqual(data.wbUsageRepairs, ['1', '1', '0']);
}

test('usage starts after the last edit and measures the span of parallel calls', currentRun);
test('usage keeps zeros and does not report partial sums as totals', partialMetrics);
test('usage counts resends but deduplicates revision and repair rounds', revisions);
