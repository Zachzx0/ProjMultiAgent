import type { CallMetrics, TaskEvent, TurnUsage } from './contracts.js';

export const usageMessages: Record<string, [string, string]> = {
    wbUsage: ['Run usage', '本次执行用量'],
    wbUsageScope: [
        'Only recorded calls in saved workflow messages, including resends. Excludes verification, chat and unsaved failures. Span includes gaps between calls.',
        '仅统计已保存执行消息中的调用，含有记录的补发。验证、问答和未提交的失败调用不计入。时间跨度含调用间隔。'
    ],
    wbUsageUnknown: ['Unknown', '未知'],
    wbUsageTotal: ['Overall', '整体'],
    wbUsageDuration: ['Start to completion, including pauses (ms)', '执行总耗时，含暂停等待（毫秒）'],
    wbUsageMetric: ['Metric', '指标'],
    wbUsageCalls: ['Calls', '调用次数'],
    wbUsageInput: ['Input tokens', '输入 Token'],
    wbUsageOutput: ['Output tokens', '输出 Token'],
    wbUsageCached: ['Cached tokens', '缓存命中 Token'],
    wbUsageCost: ['Cost (USD)', '费用（美元）'],
    wbUsageBytes: ['Material (bytes)', '材料（字节）'],
    wbUsageSpan: ['First start to last finish (ms)', '最早开始至最晚结束（毫秒）'],
    wbUsageSpawn: ['Mean cold start (ms)', '平均冷启动（毫秒）'],
    wbUsageFirst: ['Mean first output (ms)', '平均等待首次输出（毫秒）'],
    wbUsageColdFirst: ['First output, new process (ms)', '新进程平均等待首次输出（毫秒）'],
    wbUsageWarmFirst: ['First output, reused process (ms)', '复用进程平均等待首次输出（毫秒）'],
    wbUsageTools: ['Tool calls', '工具调用次数'],
    wbUsageRevisions: ['Revision rounds', '复审返工轮数'],
    wbUsageRepairs: ['Auto-repair rounds', '自动修复轮数'],
    wbUsageCold: ['New / reused processes', '新启动 / 复用进程次数'],
    wbUsageDelta: ['Delta calls', '增量调用次数'],
    wbUsageTransport: ['CLI / ACP calls', '命令行 / 常驻协议调用次数']
};

const stages: Record<string, string> = {
    wbStage_plan: '制定方案', wbStage_plan_review: '方案复审', wbStage_code: '执行方案', wbStage_code_review: '成果复审'
};

export function usageText(key: string): string {

    const pair = usageMessages[key];

    return pair ? pair[1] : stages[key] ?? key;
}

type Translate = (key: string) => string;

function aggregate(calls: TurnUsage[], key: keyof CallMetrics, t: Translate, bAverage = false): string {

    let sum = 0;
    let result = t('wbUsageUnknown');

    for (const call of calls) {
        const value = call[key];

        if (value === undefined) {
            sum = NaN;
            break;
        }

        sum += value;
    }

    if (calls.length > 0) {
        if (Number.isFinite(sum)) {
            if (bAverage) {
                result = String(Math.round(sum / calls.length));
            } else {
                result = String(Number(sum.toPrecision(12)));
            }
        }
    }

    return result;
}

function usageColumn(calls: TurnUsage[], t: Translate): Record<string, string> {

    const cold = [];
    const warm = [];
    const repairs = new Set<number>();
    const revisions = new Set<string>();
    let delta = 0;
    let acp = 0;
    let start = Infinity;
    let end = -Infinity;

    for (const call of calls) {
        start = Math.min(start, call.startedAt);
        end = Math.max(end, call.startedAt + (call.elapsedMs ?? NaN));

        if (call.bReused) {
            warm.push(call);
        } else {
            cold.push(call);
        }

        if (call.bDelta) {
            delta += 1;
        }

        if (call.transport === 'acp') {
            acp += 1;
        }

        if (call.repairRound > 0) {
            repairs.add(call.repairRound);
        }

        // 同一轮生成和复审共用轮号，多人并行及补发不重复计入返工。
        if (call.round > 1) {
            const phase = call.stage.replace(/_review$/, '');
            revisions.add(`${phase}:${call.repairRound}:${call.round}`);
        }
    }

    const span = Number.isFinite(end) ? String(end - start) : t('wbUsageUnknown');

    return {
        wbUsageCalls: String(calls.length),
        wbUsageInput: aggregate(calls, 'inputTokens', t),
        wbUsageOutput: aggregate(calls, 'outputTokens', t),
        wbUsageCached: aggregate(calls, 'cachedTokens', t),
        wbUsageCost: aggregate(calls, 'costUsd', t),
        wbUsageBytes: String(calls.reduce(sumBytes, 0)),
        wbUsageSpan: span,
        wbUsageSpawn: aggregate(cold, 'spawnMs', t, true),
        wbUsageFirst: aggregate(calls, 'firstOutputMs', t, true),
        wbUsageColdFirst: aggregate(cold, 'firstOutputMs', t, true),
        wbUsageWarmFirst: aggregate(warm, 'firstOutputMs', t, true),
        wbUsageTools: aggregate(calls, 'toolCalls', t),
        wbUsageRevisions: String(revisions.size),
        wbUsageRepairs: String(repairs.size),
        wbUsageCold: `${cold.length} / ${calls.length - cold.length}`,
        wbUsageDelta: String(delta),
        wbUsageTransport: `${calls.length - acp} / ${acp}`
    };
}

function sumBytes(total: number, call: TurnUsage): number {

    return total + call.materialBytes;
}

export function usageTable(events: TaskEvent[], t: Translate = usageText): string[][] {

    const calls: TurnUsage[] = [];

    for (const event of events) {
        if (event.kind === 'edited') {
            calls.length = 0;
        }

        for (const message of event.messages ?? []) {
            calls.push(...(message.calls ?? []));
        }
    }

    const rows: string[][] = [];

    if (calls.length > 0) {
        const header = [t('wbUsageMetric'), t('wbUsageTotal')];
        const total = usageColumn(calls, t);
        const columns = [total];

        const groups = new Map<string, TurnUsage[]>();

        for (const call of calls) {
            const group = groups.get(call.stage) ?? [];
            group.push(call);
            groups.set(call.stage, group);
        }

        for (const [stage, group] of groups) {
            header.push(t(`wbStage_${stage}`));
            columns.push(usageColumn(group, t));
        }

        rows.push(header);

        for (const key of Object.keys(total)) {
            const row = [t(key)];

            for (const column of columns) {
                row.push(column[key]);
            }

            rows.push(row);
        }
    }

    return rows;
}
