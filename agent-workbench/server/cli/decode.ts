import type { CallMetrics } from '../../shared/contracts.js';
import { antigravityToolFailure } from './agy-session.js';
import type { CallMeter } from './metrics.js';

export interface CliResult {
    text: string;

    sessionId: string;

    actualModel: string;

    metrics?: CallMetrics;
}

type RecordData = Record<string, unknown>;

class InvalidJson extends Error {}

export function failureMessage(details: string, fallback: string): string {

    let message = fallback;

    if (/model is not supported when using Codex with a ChatGPT account/i.test(details)) {
        message = 'CLI 当前 ChatGPT 登录方式不支持此 Codex 模型，请调整模型后重新验证';
    } else if (/\bmodel_not_found\b/i.test(details)) {
        message = 'CLI 找不到所选模型，请检查模型标识和当前账号权限';
    } else if (/DEEPSEEK_API_KEY (?:is )?(?:missing|required|not set|undefined)|(?:missing|set) DEEPSEEK_API_KEY\b|MISSING_CREDENTIAL.*DEEPSEEK_API_KEY/i.test(details)) {
        message = 'CLI 缺少 DeepSeek 凭据，请在 Harness 的模型设置中保存 API 密钥，或在启动工作台时提供 DEEPSEEK_API_KEY';
    } else if (/not logged in|unauthenticated|unauthorized|authentication (?:required|failed)|invalid[_ ]api[_ ]key|please (?:sign|log) in|未登录/i.test(details)) {
        message = 'CLI 尚未登录或凭据无效';
    } else if (/quota|insufficient[_ ]credits|rate[_ ]limit|usage limit|额度不足/i.test(details)) {
        message = 'CLI 额度不足或请求过于频繁';
    } else if (/permission denied|access denied|forbidden|权限不足/i.test(details)) {
        message = 'CLI 权限不足';
    } else if (/unknown option|unexpected argument|unrecognized arguments/i.test(details)) {
        message = 'CLI 不支持所配置的参数';
    }

    return message;
}

function record(value: unknown): RecordData {

    let fields: RecordData = {};

    if (value !== null) {
        if (typeof value === 'object') {
            if (!Array.isArray(value)) {
                fields = value as RecordData;
            }
        }
    }

    return fields;
}

function stringField(value: unknown): string {

    return typeof value === 'string' ? value : '';
}

function parseJson(source: string): unknown {

    let value: unknown;

    try {
        value = JSON.parse(source);
    } catch {
        throw new InvalidJson('CLI 输出格式错误，需要有效 JSON');
    }

    return value;
}

function parseObject(source: string): RecordData {

    const item = record(parseJson(source));

    if (Object.keys(item).length === 0) {
        throw new Error('CLI 未返回有效的结果对象');
    }

    return item;
}

function checkStatus(item: RecordData, source: string, bReconnecting = false): void {

    let bFailed = item.type === 'turn.failed';

    if (item.type === 'error') {
        bFailed = !bReconnecting;
    }

    if (item.error) {
        bFailed = true;
    }
    if (item.is_error === true) {
        bFailed = true;
    }
    if (item.success === false) {
        bFailed = true;
    }
    if (item.subtype) {
        if (item.subtype !== 'success') {
            bFailed = true;
        }
    }

    if (bFailed) {
        throw new Error(failureMessage(source, 'CLI 业务返回失败'));
    }
}

function singleKey(usage: unknown): string {

    const names = Object.keys(record(usage));

    return names.length === 1 ? names[0] : '';
}

function codeBuddyModel(events: unknown[], sessionId: string): string {

    let bMatched = false;
    let actualModel = '';

    for (const entry of events) {
        const message = record(entry);

        if (message.type !== 'message') {
            continue;
        }

        if (message.role !== 'assistant') {
            continue;
        }

        if (message.sessionId !== sessionId) {
            continue;
        }

        bMatched = true;
        const model = stringField(record(message.providerData).model).trim();

        if (model) {
            if (actualModel) {
                if (model !== actualModel) {
                    throw new Error('CLI 同一会话报告了多个实际模型');
                }
            }

            actualModel = model;
        }
    }

    if (!bMatched) {
        throw new Error('CLI 未返回与结果会话匹配的助手消息');
    }

    return actualModel;
}

function decodeCodeBuddy(source: string, meter?: CallMeter): CliResult {

    const events = parseJson(source);

    if (!Array.isArray(events)) {
        throw new Error('CLI 输出格式错误，需要事件数组');
    }

    const last = record(events.at(-1));

    if (last.type !== 'result') {
        throw new Error('CLI 缺少最终结果');
    }
    if (last.subtype !== 'success') {
        throw new Error('CLI 业务返回失败');
    }
    if (last.is_error !== false) {
        throw new Error('CLI 未确认调用成功');
    }

    const sessionId = stringField(last.session_id);

    if (!sessionId.trim()) {
        throw new Error('CLI 缺少结果会话编号');
    }

    const actualModel = codeBuddyModel(events, sessionId);

    if (meter) {
        meter.usage(record(last.usage), last.total_cost_usd);
    }

    return { text: stringField(last.result), sessionId, actualModel };
}

function objectResult(format: string, info: RecordData): CliResult {

    const result = {
        text: stringField(info.result),
        sessionId: stringField(info.session_id),
        actualModel: stringField(info.model)
    };

    if (format === 'claude') {
        if (!result.actualModel) {
            result.actualModel = singleKey(info.modelUsage);
        }
    } else if (format === 'gemini') {
        result.text = stringField(info.response);

        if (!result.actualModel) {
            result.actualModel = singleKey(record(info.stats).models);
        }
    } else if (format === 'json') {
        if (!result.text) {
            result.text = stringField(info.text);
        }
        if (!result.text) {
            result.text = stringField(info.response);
        }
        if (!result.sessionId) {
            result.sessionId = stringField(info.sessionId);
        }
        if (!result.sessionId) {
            result.sessionId = stringField(info.conversation_id);
        }
    } else {
        throw new Error('CLI 输出格式未配置');
    }

    return result;
}

function decodeObject(format: string, source: string, meter?: CallMeter): CliResult {

    const info = parseObject(source);
    checkStatus(info, source);

    if (meter) {
        if (format === 'claude') {
            meter.usage(record(info.usage), info.total_cost_usd);
        }
    }

    return objectResult(format, info);
}

export async function decodeAntigravityOutput(output: string, start: number, sessionId: string): Promise<CliResult> {

    const source = output.trim();
    const info = parseObject(source);
    const result = objectResult('json', info);
    const bEmpty = !result.text.trim();

    if (sessionId) {
        if (result.sessionId !== sessionId) {
            throw new Error('CLI 未返回指定会话的结果');
        }
    }

    if (bEmpty) {
        const failure = await antigravityToolFailure(result.sessionId, start, Boolean(sessionId));

        if (failure) {
            throw new Error(failure);
        }
    }

    checkStatus(info, source);

    if (info.status !== undefined) {
        if (info.status !== 'SUCCESS') {
            throw new Error('CLI Antigravity 本轮未成功完成');
        }
    }

    if (bEmpty) {
        throw new Error('CLI Antigravity 未返回有效正文，无法确认本轮结果');
    }

    return result;
}

function decodeCodex(source: string, meter?: CallMeter): CliResult {

    const result = { text: '', sessionId: '', actualModel: '' };
    let bStarted = false;
    let bCompleted = false;

    for (const [index, line] of source.split(/\r?\n/).entries()) {
        if (!line.trim()) {
            continue;
        }

        const event = parseObject(line.trim());
        const bReconnecting = /^Reconnecting\b/.test(stringField(event.message));
        checkStatus(event, line, bReconnecting);

        if (bCompleted) {
            throw new Error('CLI 在本轮结束后仍返回事件');
        }

        if (event.type === 'thread.started') {
            if (result.sessionId) {
                throw new Error('CLI 返回了多条会话');
            }

            result.sessionId = stringField(event.thread_id);
        } else if (event.type === 'turn.started') {
            if (bStarted) {
                throw new Error('CLI 上一轮尚未完成');
            }

            bStarted = true;
        } else if (event.type === 'turn.completed') {
            bCompleted = true;

            if (meter) {
                meter.usage(record(event.usage));
            }
        } else if (event.type === 'item.completed') {
            const item = record(event.item);

            if (item.type === 'agent_message') {
                result.text = stringField(item.text);

                if (meter) {
                    meter.message(index, result.text);
                }
            } else if (meter) {
                meter.codexItem(stringField(item.type));
            }
        }

        if (['thread.started', 'turn.started', 'turn.completed'].includes(stringField(event.type))) {
            if (typeof event.model === 'string') {
                result.actualModel = event.model;
            }
        }
    }

    if (!bCompleted) {
        throw new Error('CLI 本轮未完成');
    }

    return result;
}

export const dshSessionId = /^session-[a-z\d][a-z\d_-]*$/i;

interface DshOutputEvent {
    type: string;

    sessionId: string;

    text: string;
}

export class DshOutputReader {
    private sessionId = '';

    private text = '';

    private bStarted = false;

    private bCompleted = false;

    public read(line: string): DshOutputEvent {

        const event = parseObject(line);
        const type = stringField(event.type);
        let text = '';

        if (type === 'error') {
            throw new Error(failureMessage(line, 'CLI 业务返回失败'));
        }

        if (this.bCompleted) {
            throw new Error('CLI 在本轮结束后仍返回事件');
        }

        if (!type) {
            throw new Error('CLI 缺少事件类型');
        }

        if (!this.bStarted) {
            if (type !== 'session') {
                throw new Error('CLI 缺少起始会话事件');
            }

            const sessionId = stringField(event.sessionId);

            if (!dshSessionId.test(sessionId)) {
                throw new Error('CLI 未返回有效的会话编号');
            }

            this.sessionId = sessionId;
            this.bStarted = true;
        } else {
            if (type === 'session') {
                throw new Error('CLI 返回了多条会话');
            }

            if (Object.hasOwn(event, 'sessionId')) {
                if (event.sessionId !== this.sessionId) {
                    throw new Error('CLI 返回了不匹配的会话编号');
                }
            } else if (type === 'final') {
                throw new Error('CLI 终态缺少会话编号');
            }

            if (type === 'final') {
                if (record(event.reason).kind !== 'completed') {
                    throw new Error(failureMessage(line, 'CLI 业务返回失败'));
                }

                this.text = stringField(event.text);
                this.bCompleted = true;
                text = this.text;
            } else if (type === 'text') {
                text = stringField(event.text);
            }
        }

        return { type, sessionId: this.sessionId, text };
    }

    public result(): CliResult {

        if (!this.bCompleted) {
            throw new Error('CLI 本轮未完成');
        }

        return { text: this.text, sessionId: this.sessionId, actualModel: '' };
    }
}

function decodeDsh(source: string, meter?: CallMeter): CliResult {

    const reader = new DshOutputReader();

    for (const [index, line] of source.split(/\r?\n/).entries()) {
        if (line.trim()) {
            const event = reader.read(line.trim());

            if (meter) {
                meter.message(index, event.text);
            }
        }
    }

    return reader.result();
}

export function decodeOutput(format: string, output: string, meter?: CallMeter): CliResult {

    const source = output.trim();
    let result: CliResult;

    if (format === 'text') {
        result = { text: source, sessionId: '', actualModel: '' };
    } else if (format === 'codex') {
        result = decodeCodex(output, meter);
    } else if (format === 'dsh') {
        result = decodeDsh(output, meter);
    } else if (format === 'claude') {
        if (source.startsWith('[')) {
            result = decodeCodeBuddy(source, meter);
        } else {
            result = decodeObject(format, source, meter);
        }
    } else {
        result = decodeObject(format, source);
    }

    if (!result.text.trim()) {
        throw new Error('CLI 未返回有效正文');
    }

    return result;
}

export function decodeCodeBuddyOutput(output: string, diagnostics: string, meter?: CallMeter): CliResult {

    let result: CliResult;

    try {
        result = decodeOutput('claude', output, meter);
    } catch (error) {
        // CodeBuddy 的 JSON 模式可能以 0 退出且只向 stderr 写错误，诊断内容不作为模型回复。
        if (!(error instanceof InvalidJson)) {
            throw error;
        }

        if (/AuthenticationRequiredError|authentication required|not logged in|please (?:log|sign) in|未登录/i.test(diagnostics)) {
            throw new Error('CLI CodeBuddy 需要登录，请在 CodeBuddy 中执行 /login，确认所选模型可用后重新验证');
        }

        throw new Error(failureMessage(diagnostics, error.message));
    }

    return result;
}
