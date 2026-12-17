import { win32 } from 'node:path';
import { agentKey, maxParallelMembers } from '../../shared/agents.js';
import { describeAgent, type CliBinding, type CliConfig, type CliModel } from '../../shared/cli.js';
import type { TaskSnapshot, TurnUsage } from '../../shared/contracts.js';
import { AcpConnection } from './acp-connection.js';
import { AcpReply, verifySettings } from './acp-reply.js';
import { validateConfig } from './config.js';
import { validateOptions } from './options.js';
import type { OutputSink } from './process.js';
import { runCli, type CliResult, type RunLimits } from './runner.js';
import { SilenceWatch } from './silence.js';
import { codeBuddyTemplate } from './templates.js';

interface Target {
    binding: CliBinding;

    cwd: string;

    limits: RunLimits;

    onOutput: OutputSink;
}

interface Channel {
    connection: AcpConnection;

    sessionId: string;

    bCanLoad: boolean;
}

interface Prepared {
    channel?: Channel;

    bReused: boolean;
}

export function supportsCodeBuddyAcp(config: CliConfig, model: CliModel): boolean {

    let bEligible = false;

    do {
        if (config.template !== 'codebuddy') {
            break;
        }

        if (!/^codebuddy\.(cmd|exe)$/i.test(win32.basename(config.executable))) {
            break;
        }

        const original = codeBuddyTemplate().config;

        if (config.format !== original.format) {
            break;
        }

        if (JSON.stringify(config.runArgs) !== JSON.stringify(original.runArgs)) {
            break;
        }

        if (JSON.stringify(config.resumeArgs) !== JSON.stringify(original.resumeArgs)) {
            break;
        }

        for (const choice of original.models) {
            if (    choice.provider === model.provider
                &&  choice.model === model.model) {
                bEligible = true;
                break;
            }
        }
    } while (false);

    return bEligible;
}

async function initialize(channel: Channel, signal: AbortSignal): Promise<void> {

    const clientCapabilities = { _meta: { 'codebuddy.ai': { modelCallMetrics: true } } };
    const result = await channel.connection.request('initialize', { protocolVersion: 1, clientCapabilities }, signal);

    if (result.protocolVersion !== 1) {
        throw new Error('CLI ACP 未协商到协议版本 1');
    }

    const capabilities = result.agentCapabilities;

    if (typeof capabilities === 'object') {
        if (capabilities !== null) {
            if ('loadSession' in capabilities) {
                channel.bCanLoad = capabilities.loadSession === true;
            }
        }
    }
}

// 每次任务执行单独持有连接。主办和独立自审也使用不同进程，避免切换当前会话。
export class TaskAcp implements AsyncDisposable {
    private readonly channels = new Map<string, Channel>();

    private readonly unavailable = new Set<string>();

    private readonly sessions = new Set<string>();

    public constructor(task?: TaskSnapshot, private readonly bEnabled = process.env.AWB_COMMUNICATION === 'codebuddy-acp') {

        if (this.bEnabled) {
            const events = task ? task.events : [];

            for (const event of events) {
                for (const message of event.messages ?? []) {
                    if (message.sessionId) {
                        this.sessions.add(message.sessionId);
                    }
                }
            }
        }
    }

    public async run(
        target: Target, prompt: string, session: string, signal: AbortSignal, usage: TurnUsage
    ): Promise<CliResult> {

        const { binding, cwd, limits, onOutput } = target;
        const { config, verification } = binding;
        const started = performance.now();
        let prepared: Prepared = { bReused: false };

        if (this.eligible(binding)) {
            validateConfig(config);
            validateOptions(config, verification, binding);
            prepared = await this.prepare(target, session, signal, usage.duty);
        }

        signal.throwIfAborted();
        let response: CliResult;

        if (prepared.channel) {
            const { connection, sessionId } = prepared.channel;
            usage.transport = 'acp';
            usage.bReused = prepared.bReused;

            if (!prepared.bReused) {
                usage.spawnMs = connection.spawnMs;
            }

            using watch = new SilenceWatch(describeAgent(config, verification), limits);
            const reply = new AcpReply(sessionId, verification, started, watch);
            const input = { sessionId, prompt: [{ type: 'text', text: prompt }] };

            // 已交付正文后，任何错误都交回原有暂停流程，不能另起 CLI 重跑。
            const result = await connection.request('session/prompt', input, signal, reply.update.bind(reply));
            response = reply.finish(result);
            onOutput(Buffer.from(JSON.stringify({ result: response.text })), false);
        } else {
            const setupMs = Math.round(performance.now() - started);
            const options = { ...binding, bTaskTurn: true };
            response = await runCli(config, verification, cwd, prompt, session, signal, onOutput, options, limits);

            if (response.metrics) {
                response.metrics.elapsedMs = Math.round(performance.now() - started);

                if (response.metrics.firstOutputMs !== undefined) {
                    response.metrics.firstOutputMs += setupMs;
                }
            }
        }

        if (response.sessionId) {
            this.sessions.add(response.sessionId);
        }

        return response;
    }

    public async [Symbol.asyncDispose](): Promise<void> {

        const pending = [];

        for (const channel of this.channels.values()) {
            pending.push(channel.connection[Symbol.asyncDispose]());
        }

        this.channels.clear();
        await Promise.all(pending);
    }

    private eligible(binding: CliBinding): boolean {

        let bEligible = false;

        if (this.bEnabled) {
            if (binding.verification.bPassed) {
                if (    binding.effort === undefined
                    &&  binding.bFast === undefined) {
                    bEligible = supportsCodeBuddyAcp(binding.config, binding.verification);
                }
            }
        }

        return bEligible;
    }

    private async prepare(target: Target, session: string, signal: AbortSignal, duty: string): Promise<Prepared> {

        const { binding, cwd } = target;
        const { config, verification } = binding;
        const key = JSON.stringify([agentKey(binding), config.revision, config.executable, verification.model, cwd, duty === 'review']);
        let channel = this.channels.get(key);
        const prepared: Prepared = { bReused: false };

        if (channel) {
            if (channel.connection.bClosed) {
                this.channels.delete(key);
                await channel.connection[Symbol.asyncDispose]();
                channel = undefined;
            }
        }

        try {
            // 握手超时只限制本机能力探测，不限制模型输出。
            const setup = AbortSignal.any([signal, AbortSignal.timeout(12000)]);

            if (!channel) {
                if (!this.unavailable.has(key)) {
                    if (this.channels.size <= maxParallelMembers) {
                        const args = ['--acp', '--acp-transport', 'stdio', '--permission-mode', 'plan',
                            '--tools', 'Read', '--allowedTools', 'Read',
                            '--disallowedTools', 'Bash', 'PowerShell', '--model', verification.model];
                        const connection = new AcpConnection(config.executable, args, cwd);
                        channel = { connection, sessionId: '', bCanLoad: false };
                        this.channels.set(key, channel);
                        await initialize(channel, setup);
                    }
                }
            } else {
                prepared.bReused = true;
            }

            if (channel) {
                if (!session || channel.sessionId !== session) {
                    await this.openSession(channel, target, session, setup);
                }

                prepared.channel = channel;
            }
        } catch {
            this.unavailable.add(key);
            this.channels.delete(key);

            if (channel) {
                await channel.connection[Symbol.asyncDispose]();
            }

            signal.throwIfAborted();
        }

        return prepared;
    }

    private async openSession(channel: Channel, target: Target, session: string, signal: AbortSignal): Promise<void> {

        const { connection } = channel;
        const params = { cwd: target.cwd, mcpServers: [] };
        let settings;

        if (session) {
            if (!channel.bCanLoad) {
                throw new Error('CLI ACP 不支持恢复已有会话');
            }

            settings = await connection.request('session/load', { ...params, sessionId: session }, signal);

            if (settings.sessionId !== undefined) {
                if (settings.sessionId !== session) {
                    throw new Error('CLI ACP 加载了错误的会话');
                }
            }

            channel.sessionId = session;
        } else {
            settings = await connection.request('session/new', params, signal);
            const id = settings.sessionId;

            if (typeof id !== 'string') {
                throw new Error('CLI ACP 未返回有效会话');
            }

            if (!/^[^\x00-\x20]{1,512}$/.test(id)) {
                throw new Error('CLI ACP 返回的会话编号无效');
            }

            if (this.sessions.has(id)) {
                throw new Error('CLI ACP 返回了已使用的会话');
            }

            this.sessions.add(id);
            channel.sessionId = id;
        }

        verifySettings(settings, target.binding.verification);
    }
}
