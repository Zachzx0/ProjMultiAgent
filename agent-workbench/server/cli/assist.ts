import { readFileSync, writeFileSync } from 'node:fs';
import { SampleDirectory } from './workspace.js';
import { join, resolve } from 'node:path';
import { modelIdentity, type CliConfig, type CliProposal, type CliTemplate } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import { assertCanRun, failureMessage, parseObject, type Target } from './assessment.js';
import { validateConfig } from './config.js';
import { probeCli, runCli } from './runner.js';

declare const WORKBENCH_SKILL: string;

function redact(text: string): string {

    return text.replace(/\x1b\[[0-9;]*m/g, '')
        .replace(/(?:[a-z]:[\\/]|\/home\/|\/Users\/)[^\r\n]+/gi, '[local]')
        .replace(/[^\n]*(?:bearer |token[=:]|password[=:]|api[_-]?key[=:]|sk-[a-z\d_-]{12,})[^\n]*/gi, '[redacted]');
}

function officialSource(templates: CliTemplate[], key: string): string {

    let url = '';

    for (const template of templates) {
        if (template.key === key) {
            url = template.docs;
        }
    }

    return url;
}

async function fetchReference(url: string, signal: AbortSignal): Promise<string> {

    let reference = '';

    if (url) {

        try {
            const response = await fetch(url, {
                redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(7000)])
            });

            if (response.ok) {
                if (response.body) {
                    const decoder = new TextDecoder();

                    for await (const chunk of response.body) {
                        reference += decoder.decode(chunk, { stream: true });

                        if (reference.length > 600000) {
                            break;
                        }
                    }
                }
            }
        } catch {
            signal.throwIfAborted();
        }
    }

    const text = reference.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const match = text.search(/--(?:resume|output-format|model|json|print)\b/);
    let snippet = '';

    if (match >= 0) {
        snippet = text.slice(Math.max(0, match - 500), match + 5500);
    }

    return snippet;
}

export function mergeSuggestion(base: CliConfig, result: string, source: string): CliProposal {

    const data = parseObject(result);
    const config = validateConfig({
        ...base, runArgs: data.runArgs, resumeArgs: data.resumeArgs, format: data.format, models: data.models
    });
    config.models = config.models.map(modelIdentity);
    const notes = typeof data.message === 'string' ? redact(data.message).slice(0, 250) : '';

    return { config, message: source + '。请核对模型和参数后再保存。' + notes };
}

export async function assist(
    assistant: Target, proposal: CliProposal, templates: CliTemplate[], signal: AbortSignal
): Promise<CliProposal> {

    assertCanRun(assistant.config);

    if (!proposal.config.executable) {
        throw new Problem(400, '未定位目标程序，请提供本机 CLI 的完整路径。');
    }

    const config = validateConfig(proposal.config);
    const url = officialSource(templates, config.template);
    await using probeFolder = new SampleDirectory('help');
    await using folder = new SampleDirectory('config');
    let instructions: string;

    if (typeof WORKBENCH_SKILL === 'string') {
        instructions = WORKBENCH_SKILL;
    } else {
        instructions = readFileSync(resolve(import.meta.dirname, '../../../skills/configure-cli/SKILL.md'), 'utf8');
    }

    const [probe, reference] = await Promise.all([
        probeCli(config, probeFolder.path, signal), fetchReference(url, signal)
    ]);
    const packet = {
        cli: config.template, version: redact(probe.version).slice(0, 120),
        help: redact(probe.help).slice(0, 18000), official: url, reference,
        runArgs: config.runArgs, resumeArgs: config.resumeArgs, format: config.format, models: config.models.map(modelIdentity)
    };

    writeFileSync(join(folder.path, 'SKILL.md'), instructions, { flag: 'wx' });
    writeFileSync(join(folder.path, 'evidence.json'), JSON.stringify(packet), { flag: 'wx' });

    let result;

    try {
        result = await runCli(assistant.config, assistant.choice, folder.path,
            'Read only ./SKILL.md and ./evidence.json. Use the configure-cli skill on this evidence. Return only the requested JSON.',
            '', signal);
    } catch (error) {
        signal.throwIfAborted();
        throw new Problem(422, failureMessage(error));
    }

    const summary = reference ? '已参考本机帮助与官方文档' : '未获得可用的官方文档片段，已提供本机帮助与模板';

    return mergeSuggestion(config, result.text, summary);
}
