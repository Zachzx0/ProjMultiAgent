import { describeAgent, type CliConfig, type CliModel, type CliOptions } from '../../shared/cli.js';
import { cliLimits, type CliLimits } from '../../shared/timeouts.js';
import { antigravityModel } from './agy-session.js';
import { codexModel } from './codex.js';
import { validateConfig } from './config.js';
import { decodeAntigravityOutput, decodeCodeBuddyOutput, decodeOutput, dshSessionId, type CliResult } from './decode.js';
import { checkHarnessModel, harnessRunArgs, isDesktopHarness } from './dsh.js';
import { dshSessionModel } from './dsh-session.js';
import { CallMeter } from './metrics.js';
import { SampleDirectory } from './workspace.js';
import { validateOptions } from './options.js';
import { execute, executeCaptured, type OutputSink } from './process.js';
import { SilenceWatch, type ModelActivity } from './silence.js';
import { runHost } from './host.js';

export type { CliResult } from './decode.js';

export interface RunLimits extends CliLimits, ModelActivity {
}

interface RunOptions extends CliOptions {
    bTaskTurn?: boolean;
}

interface Probe {
    version: string;

    help: string;
}

function expandArgs(args: string[], model: CliModel, prompt: string, sessionId: string): string[] {

    const values = new Map([
        ['{model}', model.model], ['{provider}', model.provider], ['{session}', sessionId], ['{prompt}', prompt]
    ]);
    const expanded: string[] = [];

    for (const token of args) {
        const argument = values.get(token) ?? token;

        if (token.startsWith('{')) {
            if (argument.startsWith('-')) {
                throw new Error('CLI 参数值不能以短横线开头，请改用标准输入传递提示词');
            }
        }

        expanded.push(argument);
    }

    return expanded;
}

function optionArgs(template: string, options: RunOptions): string[] {

    const { bFast, effort } = options;
    const args: string[] = [];

    if (template === 'codex') {
        if (bFast !== undefined) {
            const tier = bFast ? 'fast' : 'default';
            args.push('-c', 'service_tier=' + JSON.stringify(tier));
        }

        if (effort !== undefined) {
            args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort));
        }
    } else if (template === 'claude') {
        if (bFast !== undefined) {
            args.push('--settings', JSON.stringify({ fastMode: bFast }));
        }

        if (effort !== undefined) {
            args.push('--effort', effort);
        }
    } else if (template === 'codebuddy') {
        if (effort !== undefined) {
            args.push('--settings', JSON.stringify({ reasoningEffort: effort }));
        }
    } else if (template === 'antigravity') {
        // 工作台已指定本轮职责。保留 plan 权限，不让额外展开的 /plan 引导模型调用终端。
        if (options.bTaskTurn) {
            args.push('--disable-slash-commands');
        }

        if (effort !== undefined) {
            args.push('--effort', effort);
        }
    }

    return args;
}

export async function runCli(
    source: CliConfig, model: CliModel, cwd: string, prompt: string, sessionId: string, signal: AbortSignal,
    onOutput?: OutputSink, options: RunOptions = {}, limits: RunLimits = cliLimits('verification')
): Promise<CliResult> {

    let result: CliResult;

    if (source.source) {
        validateOptions(source, model, options);
        result = await runHost(source, model, prompt, signal, limits, onOutput);
    } else {
        result = await runProcess(source, model, cwd, prompt, sessionId, signal, onOutput, options, limits);
    }

    return result;
}

async function runProcess(
    source: CliConfig, model: CliModel, cwd: string, prompt: string, sessionId: string, signal: AbortSignal,
    onOutput: Parameters<typeof runCli>[6], options: RunOptions, limits: RunLimits
): Promise<CliResult> {

    const config = validateConfig(source);
    validateOptions(config, model, options);
    const args = sessionId ? config.resumeArgs : config.runArgs;

    if (args.length === 0) {
        throw new Error('CLI 未配置调用或续接参数');
    }

    let input = '';

    if (!args.includes('{prompt}')) {
        input = prompt.endsWith('\n') ? prompt : prompt + '\n';
    }

    let expanded = [...optionArgs(config.template, options), ...expandArgs(args, model, prompt, sessionId)];
    let temporary;

    if (config.format === 'dsh') {
        if (sessionId) {
            if (!dshSessionId.test(sessionId)) {
                throw new Error('CLI Harness 会话编号无效');
            }
        }

        temporary = new SampleDirectory('harness-run');
    }

    await using folder = temporary;

    if (folder) {
        expanded = await harnessRunArgs(config, model, expanded, cwd, folder.path, signal);
    }

    const start = Date.now();
    using watch = new SilenceWatch(describeAgent(config, model), limits);
    let meter;

    if (options.bTaskTurn) {
        meter = new CallMeter(config.format);
    }

    // 旧调用方可能仍传入正数时限。模型调用只保留活动通知。
    const { output, diagnostics } = await executeCaptured(
        config.executable, expanded, cwd, input, signal, 0, onOutput, 0, watch.activity.bind(watch), meter
    );
    let result: CliResult;

    if (    config.template === 'antigravity'
        &&  config.format === 'json') {
        result = await decodeAntigravityOutput(output, start, sessionId);
    } else if (    config.template === 'codebuddy'
               &&  config.format === 'claude') {
        result = decodeCodeBuddyOutput(output, diagnostics, meter);
    } else {
        result = decodeOutput(config.format, output, meter);
    }

    if (sessionId) {
        if (result.sessionId !== sessionId) {
            throw new Error('CLI 未返回指定会话的结果');
        }
    }

    if (config.format === 'dsh') {
        const actual = await dshSessionModel(cwd, result.sessionId, start);
        checkHarnessModel(model, actual);
        result.actualModel = actual.model;
    } else if (config.format === 'codex') {
        if (!result.actualModel) {
            result.actualModel = await codexModel(result.sessionId, start);
        }
    } else if (    config.template === 'antigravity'
               &&  config.format === 'json') {
        if (!result.actualModel) {
            result.actualModel = await antigravityModel(result.sessionId, start, result.text, Boolean(sessionId));
        }
    }

    if (meter) {
        result.metrics = meter.metrics;
    }

    return result;
}

export async function probeCli(source: CliConfig, cwd: string, signal: AbortSignal): Promise<Probe> {

    const config = validateConfig(source);

    if (config.format === 'dsh') {
        if (!isDesktopHarness(config.executable)) {
            throw new Error('CLI 无法确认 DeepSeek Harness 桌面版入口，请重新扫描本机。');
        }
    }

    const version = await execute(config.executable, config.versionArgs, cwd, '', signal, 12000, true);
    const help = await execute(config.executable, config.helpArgs, cwd, '', signal, 12000, true);

    return { version: version.trim(), help: help.trim() };
}
