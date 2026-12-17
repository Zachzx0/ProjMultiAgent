import type { CallMetrics } from '../../shared/contracts.js';

interface Arrival {
    lines: number;

    ms: number;
}

function isCount(value: unknown): value is number {

    let bValid = false;

    if (typeof value === 'number') {
        if (Number.isSafeInteger(value)) {
            bValid = value >= 0;
        }
    }

    return bValid;
}

export class CallMeter {
    public readonly metrics: CallMetrics = {};

    private readonly arrivals: Arrival[] = [];

    private started = 0;

    private lines = 0;

    private lastOutputMs?: number;

    public constructor(private readonly format: string) {}

    public start(): void {

        this.started = performance.now();
    }

    public spawned(): void {

        this.metrics.spawnMs = this.elapsed();
    }

    public stdout(chunk: Buffer): void {

        const ms = this.elapsed();

        // 逐行协议仅保留每块结束时的累计行数，解码确认正文后再查到达时间。
        if (this.format === 'codex' || this.format === 'dsh') {
            let offset = chunk.indexOf(10);

            while (offset >= 0) {
                this.lines += 1;
                offset = chunk.indexOf(10, offset + 1);
            }

            this.arrivals.push({ lines: this.lines, ms });
        } else if (/\S/.test(chunk.toString('utf8'))) {
            if (this.format === 'text') {
                this.metrics.firstOutputMs ??= ms;
            } else {
                // 单个 JSON 对象或数组需要完整接收后才能确认结果。
                this.lastOutputMs = ms;
            }
        }
    }

    public closed(): void {

        this.metrics.elapsedMs = this.elapsed();

        if (this.lastOutputMs !== undefined) {
            this.metrics.firstOutputMs = this.lastOutputMs;
        }
    }

    public message(lineIndex: number, text: string): void {

        if (this.metrics.firstOutputMs === undefined) {
            if (text.trim()) {
                for (const arrival of this.arrivals) {
                    this.metrics.firstOutputMs = arrival.ms;

                    if (arrival.lines > lineIndex) {
                        break;
                    }
                }
            }
        }
    }

    public codexItem(type: string): void {

        if (['command_execution', 'mcp_tool_call', 'web_search', 'file_change', 'collab_tool_call'].includes(type)) {
            this.metrics.toolCalls = (this.metrics.toolCalls ?? 0) + 1;
        }
    }

    public usage(usage: Record<string, unknown>, cost?: unknown): void {

        const { input_tokens: input, output_tokens: output } = usage;
        const bClaude = this.format === 'claude';
        const cached = bClaude ? usage.cache_read_input_tokens : usage.cached_input_tokens;

        if (isCount(cached)) {
            this.metrics.cachedTokens = cached;
        }

        if (isCount(output)) {
            this.metrics.outputTokens = output;
        }

        if (isCount(input)) {
            if (bClaude) {
                // Claude 分列普通输入、缓存读取和写入，Codex 的输入已含缓存。
                const created = usage.cache_creation_input_tokens;

                if (cached === undefined || isCount(cached)) {
                    if (created === undefined || isCount(created)) {
                        const total = input + (cached ?? 0) + (created ?? 0);

                        if (isCount(total)) {
                            this.metrics.inputTokens = total;
                        }
                    }
                }
            } else {
                this.metrics.inputTokens = input;
            }
        }

        if (typeof cost === 'number') {
            if (Number.isFinite(cost) && cost >= 0) {
                this.metrics.costUsd = cost;
            }
        }
    }

    private elapsed(): number {

        return Math.round(performance.now() - this.started);
    }
}
