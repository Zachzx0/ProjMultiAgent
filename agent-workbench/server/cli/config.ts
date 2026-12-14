import { win32 } from 'node:path';
import type { CliConfig, CliModel } from '../../shared/cli.js';
import { Problem } from '../problem.js';

export const maxCliModels = 200;
const templates = ['codex', 'claude', 'gemini', 'antigravity', 'codebuddy', 'dsh', 'custom'];
const formats = ['codex', 'claude', 'gemini', 'json', 'text', 'dsh'];
const shells = /^(?:cmd|command|powershell(?:_ise)?|pwsh|wscript|cscript|mshta|wsl|bash|sh|zsh|fish|dash|nu|node|npm|npx|bun|deno|py|pythonw?[\d.]*|ruby|perl|php|javaw?|runas|sudo|rundll32|regsvr32|msiexec|schtasks|wmic|curl|wget|ssh|git)$/i;
const secret = /(?:\bsk-[\w-]{8,}|\bgh[pousr]_\w{10,}|\bAIza[\w-]{30,}|(?:api[-_]?key|access[-_]?token|password|secret|bearer)[\s:=]+)/i;
const placeholders = new Set(['{model}', '{provider}', '{prompt}', '{session}']);
const unsafeArgument = /(?:danger|unsafe|bypass|yolo|auto|unrestricted|write|full-access|privilege|elevat|no-sandbox|disable|allow|skip|credential|key|secret|token|password|auth|bearer|shell|bash|cmd|command|powershell|script|eval|config|plugin|hook|mcp|add-dir|env|file|path|url|endpoint|continue|last)/i;
const blockedCommand = /^(?:--exec(?:ute)?|--run|--system|--force|--yes|--trust|--unsafe|latest|edit|accept-edits|install|update|login|logout|uninstall|delete|remove|purge|reset|clean|sudo|runas|ssh|curl|wget|pwsh)$/i;
const fixedOptions = new Map([
    ['--sandbox', 'read-only'], ['--tools', 'Read'], ['--allowedTools', 'Read'],
    ['--mode', 'plan'], ['--permission-mode', 'plan'], ['--approval-mode', 'plan'],
    ['--resume', '{session}'], ['--conversation', '{session}'], ['-r', '{session}']
]);

function fields(value: unknown): Record<string, unknown> {

    if (typeof value !== 'object' || value === null) {
        throw new Problem(400, 'CLI 配置应为对象。');
    }

    if (Array.isArray(value)) {
        throw new Problem(400, 'CLI 配置应为对象。');
    }

    return value as Record<string, unknown>;
}

function readLabel(value: unknown, label: string, max: number): string {

    if (typeof value !== 'string') {
        throw new Problem(400, label + '必须为文本。');
    }

    const text = value.trim();

    if (text.length === 0 || text.length > max) {
        throw new Problem(400, label + '长度应在 1 到 ' + max + ' 之间。');
    }

    if (/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value)) {
        throw new Problem(400, label + '包含无效字符。');
    }

    if (secret.test(text)) {
        throw new Problem(400, '请在 CLI 中完成认证，配置中不可填写密钥。');
    }

    return text;
}

export function isLocalPath(path: string): boolean {

    return /^[a-z]:[\\/][^:*?"<>|&%!^;\x00-\x1f]*$/i.test(path);
}

export function executablePath(value: unknown): string {

    const path = readLabel(value, 'CLI 路径', 1024);

    if (!isLocalPath(path)) {
        throw new Problem(400, '请填写本机绝对路径，不支持网络路径或命令行。');
    }

    const normalized = win32.normalize(path);
    const { name, ext } = win32.parse(normalized);

    if (!/^\.(exe|cmd)$/i.test(ext)) {
        throw new Problem(400, 'CLI 入口仅支持 .exe 或 .cmd 文件。');
    }

    if (!name) {
        throw new Problem(400, 'CLI 入口缺少文件名。');
    }

    if (shells.test(name.trim())) {
        throw new Problem(400, '请直接指定 CLI，不能使用命令解释器或程序启动器。');
    }

    return normalized;
}

export function modelId(value: unknown, label: string): string {

    const text = readLabel(value, label, 160);

    if (!/^[\p{L}\p{N}_][\p{L}\p{N}._:@/+-]*$/u.test(text)) {
        throw new Problem(400, label + '须为单个标识符。');
    }

    return text;
}

export function readModel(value: unknown): CliModel {

    const row = fields(value);
    const pair: CliModel = {
        provider: modelId(row.provider, '提供商'),
        model: modelId(row.model, '模型')
    };

    const name = row.agentName;

    if (name !== undefined) {
        if (typeof name !== 'string') {
            throw new Problem(400, 'Agent 名称必须为文本。');
        }

        if (/[\r\n\u0085\u2028\u2029]/u.test(name)) {
            throw new Problem(400, 'Agent 名称只能填写一行。');
        }

        if (name.trim()) {
            pair.agentName = readLabel(name, 'Agent 名称', 60);
        }
    }

    return pair;
}

function readModels(value: unknown): CliModel[] {

    if (!Array.isArray(value)) {
        throw new Problem(400, '模型列表应为数组。');
    }

    if (value.length > maxCliModels) {
        throw new Problem(400, '模型列表最多 ' + maxCliModels + ' 项。');
    }

    const models: CliModel[] = [];
    const seen = new Set<string>();

    for (const row of value) {
        const pair = readModel(row);
        const key = pair.provider + ' ' + pair.model;

        if (seen.has(key)) {
            throw new Problem(400, '请删除重复的提供商与模型组合。');
        }

        seen.add(key);
        models.push(pair);
    }

    return models;
}

function probe(value: unknown, allowed: string[], label: string): string[] {

    if (!Array.isArray(value)) {
        throw new Problem(400, label + '应为参数数组。');
    }

    if (value.length !== 1) {
        throw new Problem(400, label + '只允许一个本地查询参数。');
    }

    if (!allowed.includes(value[0])) {
        throw new Problem(400, label + '只允许 ' + allowed.join('、') + '。');
    }

    return [value[0]];
}

function helpProbe(value: unknown, template: string): string[] {

    let args: string[] = [];

    if (template === 'codex') {
        if (Array.isArray(value)) {
            if (    value.length === 2
                &&  value[0] === 'exec'
                &&  value[1] === '--help') {
                args = ['exec', '--help'];
            }
        }
    }

    if (args.length === 0) {
        args = probe(value, ['--help', '-h', 'help'], '帮助检查');
    }

    return args;
}

function validateLiteral(arg: string, next: unknown): void {

    const required = fixedOptions.get(arg);

    if (required !== undefined) {
        if (next !== required) {
            throw new Problem(400, arg + ' 后应填写 ' + required + '。');
        }
    } else if (arg !== '--skip-git-repo-check') {
        if (!/^(?:-|-[mpr]|(?:--)?[a-z][a-z0-9_-]{0,63})$/i.test(arg)) {
            throw new Problem(400, '请使用独立参数和占位符，勿填命令或密钥。');
        }

        if (blockedCommand.test(arg)) {
            throw new Problem(400, '不支持此子命令或控制参数。');
        }

        if (unsafeArgument.test(arg) || secret.test(arg)) {
            throw new Problem(400, '不可传入命令、密钥、提权或复用最近会话的参数。');
        }
    }
}

function readArguments(value: unknown, bResume: boolean): string[] {

    if (!Array.isArray(value)) {
        throw new Problem(400, '调用参数应为数组。');
    }

    if (value.length > 64) {
        throw new Problem(400, '调用参数应为数组，最多 64 项。');
    }

    const args: string[] = [];
    const seen = new Set<string>();

    for (const [index, arg] of value.entries()) {
        if (typeof arg !== 'string') {
            throw new Problem(400, '每个调用参数应为文本。');
        }

        if (placeholders.has(arg)) {
            if (seen.has(arg)) {
                throw new Problem(400, '不能重复使用同一个占位符。');
            }

            seen.add(arg);
        } else {
            validateLiteral(arg, value[index + 1]);
        }

        args.push(arg);
    }

    if (args.length > 0) {
        if (seen.has('{session}') !== bResume) {
            throw new Problem(400, '仅续接参数需要且必须包含 {session}。');
        }
    }

    return args;
}

export function harnessDefaults() {

    const args = ['headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'never'];

    return {
        format: 'dsh',
        versionArgs: ['--version'],
        helpArgs: ['headless', '--help'],
        runArgs: [...args, '-'],
        resumeArgs: [...args, '--session-id', '{session}', '-']
    };
}

function harnessArguments(data: Record<string, unknown>) {

    const defaults = harnessDefaults();

    if (data.template !== 'dsh') {
        throw new Problem(400, '只有 DeepSeek Harness 可以使用专用输出格式。');
    }

    for (const [key, expected] of Object.entries(defaults)) {
        if (JSON.stringify(data[key]) !== JSON.stringify(expected)) {
            throw new Problem(400, 'DeepSeek Harness 自动配置只能使用内置的只读参数，请重新扫描本机。');
        }
    }

    return defaults;
}

export function validateConfig(input: unknown): CliConfig {

    const data = fields(input);

    if (typeof data.id !== 'string') {
        throw new Problem(400, 'CLI 配置编号必须为文本。');
    }

    if (!/^(?:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})?$/.test(data.id)) {
        throw new Problem(400, 'CLI 配置编号无效。');
    }

    const revision = data.revision;

    if (typeof revision !== 'number') {
        throw new Problem(400, 'CLI 配置版本必须为数字。');
    }

    if (!Number.isSafeInteger(revision) || revision < 0) {
        throw new Problem(400, 'CLI 配置版本无效。');
    }

    if ((data.id === '') !== (revision === 0)) {
        throw new Problem(400, '新增配置使用空编号与版本 0，编辑时需提供原编号与版本。');
    }

    const template = readLabel(data.template, '模板', 32);
    const format = readLabel(data.format, '输出格式', 32);

    if (!templates.includes(template)) {
        throw new Problem(400, '未知的 CLI 模板。');
    }

    if (!formats.includes(format)) {
        throw new Problem(400, '未知的输出格式。');
    }

    const name = readLabel(data.name, 'CLI 名称', 120);
    const executable = executablePath(data.executable);
    let options;

    if (format === 'dsh') {
        options = harnessArguments(data);
    } else {
        options = {
            versionArgs: probe(data.versionArgs, ['--version', '-V', '-v', 'version'], '版本检查'),
            helpArgs: helpProbe(data.helpArgs, template),
            runArgs: readArguments(data.runArgs, false),
            resumeArgs: readArguments(data.resumeArgs, true),
            format
        };
    }

    const models = readModels(data.models);

    if (format === 'dsh') {
        if (models.length > 1) {
            throw new Problem(400, 'DeepSeek Harness 自动配置只使用当前默认模型。');
        }
    }

    return { id: data.id, revision, name, template, executable, ...options, models };
}
