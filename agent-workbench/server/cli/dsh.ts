import { lstatSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CliConfig, CliModel } from '../../shared/cli.js';
import { harnessDefaults, isLocalPath, modelId } from './config.js';
import { desktopLauncher } from './desktop-launchers.js';
import { discoverableEntry, execute } from './process.js';

interface Profile {
    models: CliModel[];

    issue: string;

    bUseStore: boolean;
}

export function isDesktopHarness(executable: string): boolean {

    const path = desktopLauncher('dsh');

    return discoverableEntry(executable).toLowerCase() === path.toLowerCase();
}

// 仅接管未配置的桌面模板。用户自定义的调用方式继续按旧契约处理。
export function harnessCandidate(config: CliConfig): CliConfig {

    let candidate = config;

    if (config.template === 'dsh') {
        if (config.format === 'text') {
            if (    config.runArgs.length === 0
                &&  config.resumeArgs.length === 0
                &&  config.models.length === 0) {
                if (isDesktopHarness(config.executable)) {
                    candidate = { ...config, ...harnessDefaults() };
                }
            }
        }
    }

    return candidate;
}

// 只接受 --dump-config 中唯一的内置模块，不解释 YAML 标签或执行表达式。
function section(source: string, id: string, name: string, bAllowDisabled = false): string {

    const entries = source.split(/^- id: /m);
    let body = '';

    for (const entry of entries.slice(1)) {
        if (!entry.startsWith(id + '\n')) {
            continue;
        }

        if (body) {
            throw new Error('CLI Harness 配置中存在重复模块，请检查 headless 配置。');
        }

        const names = entry.match(/^  name: .*$/gm) ?? [];

        if (names.length !== 1) {
            throw new Error('CLI 无法确认 Harness 模块名称，请检查 headless 配置。');
        }

        if (names[0] !== "  name: '@deepseek-ai/" + name + "'") {
            throw new Error('CLI 无法识别 Harness 的内置模块，请检查 headless 配置。');
        }

        if (!bAllowDisabled) {
            if (/^  disabled: (?!false$)/m.test(entry)) {
                throw new Error('CLI Harness 所需模块已禁用，请检查 headless 配置。');
            }
        }

        body = entry;
    }

    return body;
}

function identifier(body: string, field: string): string {

    const prefix = '    ' + field + ': ';
    let value = '';

    for (const line of body.split('\n')) {
        if (line.startsWith(prefix)) {
            if (value) {
                throw new Error('CLI 无法确定唯一默认模型，请在 Harness 中检查 headless 默认模型。');
            }

            const raw = line.slice(prefix.length).trim().replace(/^(['"])(.+)\1$/, '$2');
            value = modelId(raw, 'Harness 默认模型或服务商');
        }
    }

    return value;
}

function hasLocalStore(): boolean {

    const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
    let bAvailable = false;

    if (isLocalPath(home)) {
        const file = lstatSync(join(home, '.credentials.yaml'), { throwIfNoEntry: false });

        if (file) {
            if (file.isFile()) {
                bAvailable = file.size > 0;
            }
        }
    }

    return bAvailable;
}

function supportsReadOnly(permissions: string): boolean {

    const presets = permissions.match(/^    presets:/gm) ?? [];
    const readOnly = permissions.match(/^      read-only:/gm) ?? [];
    let bSupported = false;

    if (presets.length === 1) {
        if (readOnly.length === 1) {
            bSupported = /^  config:\n    presets:\n      read-only:\n        sandbox: read-only\n        approval: (?:ask|never)\n(?!        )/m.test(permissions);
        }
    }

    return bSupported;
}

function configureAuthentication(text: string, profile: Profile): void {

    if (!process.env.DEEPSEEK_API_KEY) {
        const credentials = section(text, 'credentials', 'dsh-credentials-local', true);
        const adapter = section(text, 'llm-deepseek', 'dsh-llm-deepseek-api-key');

        if (!credentials || !adapter) {
            profile.issue = '请在 Harness 中恢复内置的 DeepSeek 服务和凭据模块，再重新扫描。';
        } else if (!hasLocalStore()) {
            profile.issue = '请在 DeepSeek Harness 的模型设置中保存 API 密钥，再重新扫描。';
        } else {
            profile.bUseStore = /^  disabled: true$/m.test(credentials);
        }
    }
}

export function parseHarnessProfile(source: string): Profile {

    const text = source.replace(/\r\n/g, '\n');
    const selection = section(text, 'agent-default-model', 'dsh-agent-default-model');
    const provider = identifier(selection, 'provider');
    const model = identifier(selection, 'model');
    const permissions = section(text, 'permission', 'dsh-permission-presets');
    const profile: Profile = { models: [], issue: '', bUseStore: false };

    if (!supportsReadOnly(permissions)) {
        profile.issue = '请在 Harness 中恢复 headless 的 read-only 只读权限预设，再重新扫描。';
    } else if (!provider || !model) {
        profile.issue = '请在 Harness 中选择 headless 的默认服务商和模型，再重新扫描。';
    } else {
        profile.models.push({ provider, model });

        if (provider === 'deepseek-official') {
            configureAuthentication(text, profile);
        }
    }

    return profile;
}

export async function readHarnessProfile(config: CliConfig, cwd: string, signal: AbortSignal): Promise<Profile> {

    if (!isDesktopHarness(config.executable)) {
        throw new Error('CLI 无法确认 DeepSeek Harness 桌面版入口，请重新扫描本机。');
    }

    const args = ['--profile', 'headless', '--dump-config'];
    const source = await execute(config.executable, args, cwd, '', signal, 12000, true);

    return parseHarnessProfile(source);
}

export function checkHarnessModel(model: CliModel, selected: CliModel): void {

    if (    model.provider !== selected.provider
        ||  model.model !== selected.model) {
        throw new Error('CLI Harness 模型或服务商与绑定不一致，请重新扫描并验证模型。');
    }
}

export async function harnessRunArgs(
    config: CliConfig, model: CliModel, args: string[], cwd: string, folder: string, signal: AbortSignal
): Promise<string[]> {

    const profile = await readHarnessProfile(config, cwd, signal);

    if (profile.issue) {
        throw new Error('CLI ' + profile.issue);
    }

    checkHarnessModel(model, profile.models[0]);
    let command = args;

    if (profile.bUseStore) {
        // headless 默认禁用桌面凭据服务。只启用 Harness 自己的服务，不读取或复制密钥。
        const path = join(folder, 'credentials.yml');
        writeFileSync(path, '- id: credentials\n  disabled: false\n', { flag: 'wx' });
        command = ['--profile', 'headless', '--patch', path, ...args.slice(1)];
    }

    return command;
}
