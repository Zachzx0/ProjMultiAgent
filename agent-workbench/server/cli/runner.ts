import type { CliConfig, CliModel } from '../../shared/cli.js';
import { cliLimits, type CliLimits } from '../../shared/timeouts.js';
import { codexModel } from './codex.js';
import { validateConfig } from './config.js';
import { decodeOutput, type CliResult } from './decode.js';
import { execute, type OutputSink } from './process.js';

export type { CliResult } from './decode.js';

export interface RunLimits extends CliLimits {
    onActivity?: () => void;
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

export async function runCli(
    source: CliConfig, model: CliModel, cwd: string, prompt: string, sessionId: string, signal: AbortSignal,
    onOutput?: OutputSink, limits: RunLimits = cliLimits('verification')
): Promise<CliResult> {

    const config = validateConfig(source);
    const args = sessionId ? config.resumeArgs : config.runArgs;

    if (args.length === 0) {
        throw new Error('CLI 未配置调用或续接参数');
    }

    let input = '';

    if (!args.includes('{prompt}')) {
        input = prompt.endsWith('\n') ? prompt : prompt + '\n';
    }

    const expanded = expandArgs(args, model, prompt, sessionId);
    const start = Date.now();
    const output = await execute(
        config.executable, expanded, cwd, input, signal, limits.totalMs, false, onOutput, limits.idleMs, limits.onActivity
    );
    const result = decodeOutput(config.format, output);

    if (sessionId) {
        if (result.sessionId !== sessionId) {
            throw new Error('CLI 未返回指定会话的结果');
        }
    }

    if (config.format === 'codex') {
        if (!result.actualModel) {
            result.actualModel = await codexModel(result.sessionId, start);
        }
    }

    return result;
}

export async function probeCli(source: CliConfig, cwd: string, signal: AbortSignal): Promise<Probe> {

    const config = validateConfig(source);
    const version = await execute(config.executable, config.versionArgs, cwd, '', signal, 12000, true);
    const help = await execute(config.executable, config.helpArgs, cwd, '', signal, 12000, true);

    return { version: version.trim(), help: help.trim() };
}
