import { addAbortListener } from 'node:events';
import type { CliModel } from '../../../agent-workbench/shared/cli.js';
import type { CallMetrics } from '../../../agent-workbench/shared/contracts.js';
import type { HostModels, HostRequest, HostRoute } from '../../../agent-workbench/server/cli/host.js';
import type { CliResult } from '../../../agent-workbench/server/cli/runner.js';
import { CliService } from '../../../agent-workbench/server/cli/service.js';
import type { WorkbenchStore } from '../../../agent-workbench/server/store.js';
import { Problem } from '../../../agent-workbench/server/problem.js';

// 仅使用 DSH 0.3.0-rc.1 的公开 LlmRuntime。请求不携带宿主会话、工作目录或工具。
interface Provider {
    id: string;

    name: string;
}

interface CatalogModel extends Provider {
    provider: string;

    inputModalities?: string[];
}

interface StreamChunk {
    type: string;

    text?: string;

    blockType?: string;

    block?: { type: string; text: string };

    reason?: { kind: string };

    usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };
}

interface PreparedCall {
    config: CliModel;

    stream(options: object): AsyncIterable<StreamChunk>;
}

interface Llm {
    listProviders(): Provider[];

    listModels(provider: string): Promise<CatalogModel[]>;

    prepareCall(model: CliModel, signal: AbortSignal): Promise<PreparedCall>;
}

interface Context {
    get?(name: string): Llm;

    llm?: Llm;
}

function resolveLlm(context: Context) {

    let llm;

    if (context.get) {
        llm = context.get('llm');
    }

    return llm ?? context.llm;
}

function routeFor(provider: Provider, model: string, issue = ''): HostRoute {

    const bAcp = /^acp-/i.test(provider.id);
    let message = issue;

    if (bAcp) {
        message = '未探测外部模型。此 ACP 适配器要求真实的 DSH 会话，无法核验 Agent 自带工具的只读权限和会话隔离。可切换到已验证的本机 CLI 或 CodeBuddy ACP。';
    }

    const bReady = !message;

    if (bReady) {
        message = '无工具调用，按宿主绑定的模型路由核验。主办由工作台补齐上下文，复审独立。指定项目时仅可根据材料复审。';
    }

    const source = bAcp ? 'dsh-acp' : 'dsh-native';
    const name = (bAcp ? 'DSH ACP · ' : 'DSH · ') + provider.name;

    return {
        provider: provider.id, model, source, name,
        roles: { bAuthor: bReady, bExecutor: bReady, bReviewer: bReady, bProject: false, message }
    };
}

async function readModels(llm: Llm, signal: AbortSignal, provider: Provider): Promise<CatalogModel[]> {

    // listModels 不接受信号。取消后放弃未完成的目录结果，不能把它发布到下一轮。
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const cancelled = Promise.withResolvers<never>();
    const listener = addAbortListener(deadline, cancelled.reject.bind(null, new Error('取消读取目录')));
    let models: CatalogModel[];

    try {
        deadline.throwIfAborted();
        models = await Promise.race([llm.listModels(provider.id), cancelled.promise]);
    } finally {
        listener[Symbol.dispose]();
    }

    return models;
}

async function providerModels(llm: Llm, signal: AbortSignal, provider: Provider): Promise<HostRoute[]> {

    let routes: HostRoute[];

    // ACP 适配器在目录缓存过期时会启动外部进程。仅展示已注册的服务商。
    if (/^acp-/i.test(provider.id)) {
        routes = [routeFor(provider, '')];
    } else {
        routes = await nativeModels(llm, signal, provider);
    }

    return routes;
}

async function nativeModels(llm: Llm, signal: AbortSignal, provider: Provider): Promise<HostRoute[]> {

    const routes: HostRoute[] = [];

    try {
        const models = await readModels(llm, signal, provider);

        for (const model of models) {
            if (model.provider !== provider.id) {
                throw new Error('服务商与模型目录不匹配');
            }

            let issue = '';

            if (typeof llm.prepareCall !== 'function') {
                issue = '当前宿主不能绑定精确模型，请升级或切换入口。';
            } else if (model.inputModalities) {
                if (!model.inputModalities.includes('text')) {
                    issue = '该模型无法接收工作台的文本材料。';
                }
            }

            routes.push(routeFor(provider, model.id, issue));
        }

        if (!models.length) {
            routes.push(routeFor(provider, '', '宿主没有列出可选模型，请检查登录或连接状态。'));
        }
    } catch {
        signal.throwIfAborted();
        routes.splice(0, routes.length, routeFor(provider, '', '该服务商的模型目录暂不可用，请检查连接后刷新。'));
    }

    return routes;
}

class VisibleReply {
    private readonly metrics: CallMetrics = { toolCalls: 0 };

    private readonly start = performance.now();

    private bFinished = false;

    private text = '';

    private pending = '';

    public collect(chunk: StreamChunk, request: HostRequest): void {

        request.signal.throwIfAborted();

        if (this.bFinished) {
            throw new Problem(422, '宿主在响应结束后继续发送数据，已拒绝该结果。');
        }

        request.activity();

        if (chunk.type === 'finish') {
            if (!chunk.reason) {
                throw new Problem(422, '宿主未提供结束原因。');
            }

            if (chunk.reason.kind !== 'stop') {
                throw new Problem(422, '宿主模型未正常完成，请检查登录、额度或模型限制。未自动重试。');
            }

            this.bFinished = true;
        } else if (chunk.type === 'usage') {
            const { usage } = chunk;

            if (usage) {
                this.metrics.inputTokens = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
                this.metrics.outputTokens = usage.outputTokens;
                this.metrics.cachedTokens = usage.cacheReadTokens;
            }
        } else if (chunk.type === 'text-delta') {
            const delta = chunk.text ?? '';
            this.pending += delta;
            this.output(delta, request);
        } else if (chunk.type === 'block-end') {
            this.completeBlock(chunk, request);
        } else if (    chunk.type === 'tool-call-delta'
                   ||  chunk.blockType === 'tool-call') {
            throw new Problem(422, '无工具请求收到工具调用，已拒绝执行。');
        }

        if (this.text.length + this.pending.length > 16 * 1024 * 1024) {
            throw new Problem(422, '宿主模型输出过长，已停止接收。');
        }
    }

    public result(actualModel: string): CliResult {

        if (!this.bFinished) {
            throw new Problem(422, '宿主模型响应中断，未自动重试。');
        }

        const text = this.text + this.pending;

        if (!text.trim()) {
            throw new Problem(422, '宿主模型没有返回可见文本。');
        }

        this.metrics.elapsedMs = Math.round(performance.now() - this.start);

        return { actualModel, text, sessionId: '', metrics: this.metrics };
    }

    private output(delta: string, request: HostRequest): void {

        this.metrics.firstOutputMs ??= Math.round(performance.now() - this.start);

        if (request.output) {
            request.output(Buffer.from(delta), false);
        }
    }

    private completeBlock(chunk: StreamChunk, request: HostRequest): void {

        const { block } = chunk;

        if (!block) {
            throw new Problem(422, '宿主响应缺少完整内容块。');
        }

        if (block.type === 'text') {
            if (!this.pending) {
                this.output(block.text, request);
            } else if (block.text !== this.pending) {
                throw new Problem(422, '宿主返回的分段文本与最终文本不符。');
            }

            this.text += block.text;
            this.pending = '';
        } else if (block.type !== 'reasoning') {
            throw new Problem(422, '仅接受文本结果，不执行模型返回的工具调用。');
        }
    }
}

export class HarnessModels implements HostModels {
    public constructor(private readonly context: Context) {

    }

    public async list(signal: AbortSignal): Promise<HostRoute[]> {

        let routes: HostRoute[] = [];

        try {
            signal.throwIfAborted();
            const llm = resolveLlm(this.context);

            if (llm) {
                const providers = llm.listProviders();
                const results = await Promise.all(providers.map(providerModels.bind(null, llm, signal)));
                routes = results.flat();
            }
        } catch {
            signal.throwIfAborted();
        }

        if (!routes.length) {
            routes.push(routeFor({ id: '', name: '模型服务' }, '', '未检测到已注册的宿主模型。请检查 DSH 模型设置后刷新。'));
        }

        return routes;
    }

    public async generate(request: HostRequest): Promise<CliResult> {

        const { signal, model, prompt } = request;
        const { provider } = model;
        const reply = new VisibleReply();
        let actualModel = '';

        try {
            signal.throwIfAborted();
            const llm = resolveLlm(this.context);

            if (!llm) {
                throw new Problem(409, '宿主模型服务已断开。');
            }

            if (/^acp-/i.test(provider)) {
                throw new Problem(422, '无法核验 ACP 会话的只读隔离，未发送材料。');
            }

            const prepared = await llm.prepareCall({ provider, model: model.model }, signal);
            signal.throwIfAborted();
            actualModel = prepared.config.model;

            if (    prepared.config.provider !== provider
                ||  actualModel !== model.model) {
                throw new Problem(422, '宿主实际绑定的服务商或模型已变化，未发送材料。');
            }

            const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }] }];
            const stream = prepared.stream({ ...prepared.config, messages, signal, tools: [] });

            for await (const chunk of stream) {
                reply.collect(chunk, request);
            }

            signal.throwIfAborted();
        } catch (error) {
            signal.throwIfAborted();

            if (error instanceof Problem) {
                throw error;
            }

            throw new Problem(422, '宿主模型调用失败，请检查服务商和模型设置。未自动重试。');
        }

        return reply.result(actualModel);
    }
}

function hostCli(models: HarnessModels, savedRoot: string, store: WorkbenchStore): CliService {

    return new CliService(savedRoot, store, undefined, models);
}

export function createHostCliFactory(ctx: unknown) {

    const models = new HarnessModels(ctx as Context);

    return hostCli.bind(null, models);
}
