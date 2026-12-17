import type { CliModel } from '../../shared/cli.js';
import type { CallMetrics } from '../../shared/contracts.js';
import { AcpProtocolError } from './acp-connection.js';
import { canonical } from './assessment.js';
import type { CliResult } from './decode.js';
import type { SilenceWatch } from './silence.js';

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {

    let result: Fields = {};

    if (typeof value === 'object' && value !== null) {
        if (!Array.isArray(value)) {
            result = value as Fields;
        }
    }

    return result;
}

function verifyModel(model: unknown, expected: CliModel): void {

    if (typeof model !== 'string') {
        throw new AcpProtocolError('缺少模型标识');
    }

    const parts = model.split('/');

    if (parts.length > 1) {
        if (parts.slice(0, -1).join('/').toLowerCase() !== expected.provider.toLowerCase()) {
            throw new AcpProtocolError('返回的提供商不匹配');
        }
    }

    if (canonical(model) !== canonical(expected.model)) {
        throw new AcpProtocolError('返回的模型不匹配');
    }
}

export function verifySettings(data: Fields, expected: CliModel): void {

    let mode = fields(data.modes).currentModeId;
    let model = fields(data.models).currentModelId;

    if (Array.isArray(data.configOptions)) {
        for (const option of data.configOptions) {
            const { id, currentValue } = fields(option);

            if (id === 'mode') {
                mode = currentValue;
            } else if (id === 'model') {
                model = currentValue;
            }
        }
    }

    if (mode !== 'plan') {
        throw new AcpProtocolError('未确认只读计划模式');
    }

    verifyModel(model, expected);
}

function requestId(data: Fields): string {

    const meta = fields(data._meta);
    const id = meta['codebuddy.ai/requestId'] ?? meta['codebuddy.ai/conversationRequestId'];

    if (typeof id !== 'string') {
        throw new AcpProtocolError('无法核对本次调用编号');
    }

    if (!id) {
        throw new AcpProtocolError('无法核对本次调用编号');
    }

    return id;
}

function toolId(value: unknown): string {

    if (typeof value !== 'string') {
        throw new AcpProtocolError('缺少有效工具调用编号');
    }

    if (!value.trim()) {
        throw new AcpProtocolError('缺少有效工具调用编号');
    }

    return value;
}

function emptyInput(value: unknown): boolean {

    let bEmpty = false;

    if (value !== null && typeof value === 'object') {
        if (!Array.isArray(value)) {
            bEmpty = Object.keys(value).length === 0;
        }
    }

    return bEmpty;
}

// CodeBuddy 2.191 在工具参数到齐前会发出 kind=other 的空预告，工具名也可能稍后才到。
function isReadPreview(update: Fields): boolean {

    const meta = fields(update._meta);
    let bPreview = false;

    do {
        if (update.sessionUpdate !== 'tool_call') {
            break;
        }

        if (update.status !== 'in_progress') {
            break;
        }

        if (update.title !== 'Read' && update.title !== '') {
            break;
        }

        if (meta['codebuddy.ai/toolArgumentsComplete'] !== undefined) {
            break;
        }

        if (!emptyInput(update.input)) {
            break;
        }

        bPreview = emptyInput(update.rawInput);
    } while (false);

    return bPreview;
}

// 会话配置仅表示选择。实际回复还必须与本轮 CodeBuddy 成功调用的模型记录对应。
export class AcpReply {
    private readonly metrics: CallMetrics = {};

    private readonly models = new Map<string, string>();

    private readonly chunks: string[] = [];

    private readonly pendingTools = new Set<string>();

    private readonly confirmedReads = new Set<string>();

    private turnRequestId = '';

    public constructor(
        private readonly sessionId: string,
        private readonly choice: CliModel,
        private readonly started: number,
        private readonly watch: SilenceWatch
    ) {}

    public update(params: Fields): void {

        if (params.sessionId !== this.sessionId) {
            throw new AcpProtocolError('收到了其他会话的消息');
        }

        const update = fields(params.update);
        const type = update.sessionUpdate;
        this.watch.activity();

        if (type === 'agent_message_chunk') {
            const content = fields(update.content);
            const meta = fields(update._meta);

            if (meta['codebuddy.ai/isCompactInternal'] !== true) {
                if (content.type === 'text') {
                    if (typeof content.text === 'string') {
                        this.append(requestId(update), content.text);
                    }
                }
            }
        } else if (type === 'usage_update') {
            this.trackModel(update);
        } else if (type === 'current_mode_update') {
            if (update.currentModeId !== 'plan') {
                throw new AcpProtocolError('权限发生变化');
            }
        } else if (type === 'config_option_update') {
            verifySettings(update, this.choice);
        } else if (type === 'tool_call' || type === 'tool_call_update') {
            this.trackTool(update);
        }
    }

    public finish(result: Fields): CliResult {

        if (result.stopReason !== 'end_turn') {
            throw new AcpProtocolError('本轮未正常结束');
        }

        if (this.pendingTools.size > 0) {
            throw new AcpProtocolError('未确认只读工具类型，已停止接收结果');
        }

        const id = requestId(result);

        if (this.turnRequestId !== id) {
            throw new AcpProtocolError('未返回本轮正文');
        }

        const actualModel = this.models.get(id);

        if (!actualModel) {
            throw new AcpProtocolError('缺少本轮实际模型证据');
        }

        const text = this.chunks.join('');

        if (!text.trim()) {
            throw new AcpProtocolError('未返回本轮最终正文');
        }

        // 成功收到整轮消息后，零次表示本通道未观察到读取，不代表模型在外部没有动作。
        this.metrics.toolCalls = this.confirmedReads.size;
        this.metrics.elapsedMs = Math.round(performance.now() - this.started);

        return { text, actualModel, sessionId: this.sessionId, metrics: this.metrics };
    }

    private trackTool(update: Fields): void {

        const { toolCallId, kind } = update;
        const meta = fields(update._meta);
        const name = meta['codebuddy.ai/toolName'];

        // 只显示固定的工具名称。标题、未知名称和参数都可能包含用户的命令或文件内容。
        if (name === 'Bash' || name === 'PowerShell') {
            throw new AcpProtocolError('请求调用 ' + name + '，当前只允许 Read 读取文件。已暂停，未重发。');
        }

        if (    name !== undefined
            &&  name !== ''
            &&  name !== 'Read') {
            throw new AcpProtocolError('收到了非读取工具调用');
        }

        if (meta['codebuddy.ai/isSubagent'] === true) {
            throw new AcpProtocolError('不允许子代理调用工具');
        }

        if (    meta['codebuddy.ai/requestId'] !== undefined
            ||  meta['codebuddy.ai/conversationRequestId'] !== undefined) {
            this.bindRequest(requestId(update));
        }

        if (update.sessionUpdate === 'tool_call_update') {
            this.checkToolUpdate(update);
        } else if (kind === 'other' && isReadPreview(update)) {
            const id = toolId(toolCallId);

            if (this.confirmedReads.has(id)) {
                throw new AcpProtocolError('只读工具类型发生变化');
            }

            // 仅记录预告，不执行、不授予权限，也不计数。必须收到同编号的正式 read 事件。
            this.pendingTools.add(id);
        } else if (kind === 'read') {
            const id = toolId(toolCallId);
            this.pendingTools.delete(id);

            if (!this.confirmedReads.has(id)) {
                // 同一次请求中，读取前的正文属于过程说明。仅在首次确认该读取时清空正文，保留请求编号。
                this.chunks.length = 0;
                this.confirmedReads.add(id);
            }
        } else {
            throw new AcpProtocolError('收到了非读取工具调用');
        }
    }

    private checkToolUpdate(update: Fields): void {

        const { kind, status } = update;

        if (kind !== undefined && kind !== 'read') {
            throw new AcpProtocolError('收到了非读取工具调用');
        }

        const id = toolId(update.toolCallId);

        if (!this.confirmedReads.has(id)) {
            if (!this.pendingTools.has(id)) {
                throw new AcpProtocolError('收到了未知工具调用的更新');
            }

            if (    status === 'completed'
                ||  status === 'failed'
                ||  status === 'cancelled') {
                throw new AcpProtocolError('未确认只读工具类型，已停止接收结果');
            }
        }
    }

    private bindRequest(id: string): void {

        if (this.turnRequestId && this.turnRequestId !== id) {
            throw new AcpProtocolError('本轮请求编号不一致');
        }

        this.turnRequestId = id;
    }

    private append(id: string, text: string): void {

        this.bindRequest(id);

        if (text.trim()) {
            this.metrics.firstOutputMs ??= Math.round(performance.now() - this.started);
        }

        this.chunks.push(text);
    }

    private trackModel(update: Fields): void {

        const usage = fields(fields(update._meta).usage);

        if (Array.isArray(usage.model_calls)) {
            for (const item of usage.model_calls) {
                const { result, model } = fields(item);

                if (result === 'success') {
                    verifyModel(model, this.choice);
                    this.models.set(requestId(update), String(model));
                }
            }
        }
    }
}
