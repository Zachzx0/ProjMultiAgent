import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { codexEfforts, type CliCapabilities, type CliConfig, type CliModel, type CliProposal, type CliTemplate } from '../../shared/cli.js';
import { executablePath, isLocalPath, maxCliModels, modelId } from './config.js';
import { desktopLauncher } from './desktop-launchers.js';
import { discoverableEntry, execute, isNpmCodex } from './process.js';

function cacheRows(): unknown[] {

    const path = win32.join(process.env.USERPROFILE ?? '', '.codex', 'models_cache.json');
    let rows: unknown[] = [];

    try {
        if (isLocalPath(path)) {
            const file = lstatSync(path);

            if (!file.isFile()) {
                throw new Error();
            }

            if (file.size < 8_388_608) {
                const cache = JSON.parse(readFileSync(path, 'utf8'));

                if (Array.isArray(cache.models)) {
                    rows = cache.models;
                }
            }
        }
    } catch {
        // 模型缓存可缺失、不可读或正在更新。用户始终可以手动配置。
    }

    return rows;
}

function catalogValues(rows: unknown[], key: string): Set<string> {

    const values = new Set<string>();

    for (const row of rows) {
        if (    row === null
            ||  typeof row !== 'object') {
            continue;
        }

        const value = (row as Record<string, unknown>)[key];

        if (typeof value === 'string') {
            values.add(value);
        }
    }

    return values;
}

function cachedCapabilities(row: Record<string, unknown>): CliCapabilities {

    const levels = row.supported_reasoning_levels;
    const speeds = row.additional_speed_tiers;
    const tiers = row.service_tiers;
    let efforts = codexEfforts;
    let bFast = true;

    if (Array.isArray(levels)) {
        const supported = catalogValues(levels, 'effort');
        efforts = codexEfforts.filter(supported.has, supported);
    }

    if (Array.isArray(tiers)) {
        const ids = catalogValues(tiers, 'id');
        bFast = ids.has('priority') || ids.has('fast');
    } else if (Array.isArray(speeds)) {
        bFast = speeds.includes('fast');
    }

    return { bFast, efforts };
}

function codexModels(rows: unknown[], capabilities: Record<string, CliCapabilities>, bBundled = false): CliModel[] {

    const models: CliModel[] = [];
    const seen = new Set<string>();

    for (const item of rows) {
        if (item === null || typeof item !== 'object') {
            continue;
        }

        if (!('slug' in item)) {
            continue;
        }

        if (bBundled) {
            if (!('visibility' in item)) {
                continue;
            }

            if (item.visibility !== 'list') {
                continue;
            }
        }

        const slug = item.slug;

        if (typeof slug !== 'string') {
            continue;
        }

        if (!/^(?:gpt-|codex-|o\d)[a-z0-9.-]{1,100}$/.test(slug)) {
            continue;
        }

        try {
            modelId(slug, '模型');
        } catch {
            continue;
        }

        if (!seen.has(slug)) {
            seen.add(slug);
            models.push({ provider: 'OpenAI', model: slug });
            capabilities[slug] = cachedCapabilities(item);
        }

        if (models.length === maxCliModels) {
            break;
        }
    }

    return models;
}

export async function bundledCodexModels(executable: string, cwd: string, signal: AbortSignal): Promise<CliModel[]> {

    let models: CliModel[] = [];

    if (isNpmCodex(executable)) {
        try {
            // 多个客户端共用同一份缓存，旧客户端刷新后可能缺少 npm 版支持的模型。
            const output = await execute(executable, ['debug', 'models', '--bundled'], cwd, '', signal, 12000);
            const catalog = JSON.parse(output);

            if (Array.isArray(catalog.models)) {
                models = codexModels(catalog.models, {}, true);
            }
        } catch {
            signal.throwIfAborted();
            // 旧版不支持离线目录时沿用已保存的条目和本机缓存。
        }
    }

    return models;
}

function template(key: string, name: string, aliases: string[], docs: string, format = 'text'): CliTemplate {

    const config: CliConfig = {
        id: '', revision: 0, name, template: key, executable: '',
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: [], resumeArgs: [], format, models: []
    };

    return { key, name, docs, aliases, config };
}

export function codeBuddyTemplate(): CliTemplate {

    const buddy = template('codebuddy', 'CodeBuddy Code · 混元', ['codebuddy', 'codebuddy code', '混元', 'hunyuan'], 'https://www.codebuddy.cn/docs/cli/cli-reference', 'claude');
    buddy.config.runArgs = ['--print', '--output-format', 'json', '--tools', 'Read', '--allowedTools', 'Read', '--model', '{model}'];
    buddy.config.resumeArgs = [...buddy.config.runArgs, '--resume', '{session}'];
    buddy.config.models = [
        { provider: 'Hunyuan', model: 'hy4std' },
        { provider: 'Hunyuan', model: 'hy4flash-free' },
        { provider: 'DeepSeek', model: 'deepseek-v4.1-flash' }
    ];

    return buddy;
}

export function cliTemplates(): CliTemplate[] {

    const codex = template('codex', 'Codex', ['codex', 'openai codex', 'codex cli'], 'https://developers.openai.com/codex/cli/reference/', 'codex');
    const options = ['--skip-git-repo-check', '--json', '--model', '{model}'];
    codex.config.helpArgs = ['exec', '--help'];
    codex.config.runArgs = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--json', '--model', '{model}', '-'];
    codex.config.resumeArgs = ['exec', '--sandbox', 'read-only', 'resume', ...options, '{session}', '-'];
    codex.capabilities = {};
    codex.config.models = codexModels(cacheRows(), codex.capabilities);

    const model = ['--model', '{model}'];
    const output = ['--output-format', 'json'];
    const resume = ['--resume', '{session}'];
    const claude = template('claude', 'Claude Code', ['claude', 'claude code', 'anthropic'], 'https://code.claude.com/docs/en/cli-reference', 'claude');
    claude.config.runArgs = ['--print', ...output, '--tools', 'Read', ...model];
    claude.config.resumeArgs = [...claude.config.runArgs, ...resume];

    const gemini = template('gemini', 'Gemini CLI', ['gemini', 'gemini cli'], 'https://geminicli.com/docs/reference/configuration/', 'gemini');
    gemini.config.runArgs = ['--approval-mode', 'plan', ...output, ...model];
    gemini.config.resumeArgs = [...gemini.config.runArgs, ...resume];

    const agy = template('antigravity', 'Antigravity CLI', ['agy', 'antigravity', 'antigravity cli'], 'https://antigravity.google/docs/cli/headless/', 'json');
    agy.config.runArgs = ['--mode', 'plan', ...output, ...model, '-p', '{prompt}'];
    agy.config.resumeArgs = [...agy.config.runArgs, '--conversation', '{session}'];

    const buddy = codeBuddyTemplate();

    const dsh = template('dsh', 'DeepSeek Harness', ['dsh', 'deepseek', 'deepseek harness'], 'https://github.com/deepseek-ai/deepseek-harness');
    const custom = template('custom', '自定义 CLI', [], '');

    return [codex, claude, gemini, agy, buddy, dsh, custom];
}

export function searchDirectories(): string[] {

    const user = process.env.USERPROFILE ?? '';
    const local = process.env.LOCALAPPDATA ?? '';
    const programs = process.env.ProgramFiles ?? '';
    const path = (process.env.PATH ?? '').split(';');
    const directories = new Set<string>();

    path.push(
        win32.join(user, '.local', 'bin'), win32.join(user, '.codex', 'bin'), win32.join(user, 'scoop', 'shims'),
        win32.join(local, 'agy', 'bin'), win32.join(local, 'Microsoft', 'WinGet', 'Links'),
        win32.join(process.env.APPDATA ?? '', 'npm'), win32.join(programs, 'nodejs')
    );

    for (const entry of path) {
        const folder = entry.trim().replace(/^"(.*)"$/, '$1');

        if (isLocalPath(folder)) {
            directories.add(win32.normalize(folder));
        }
    }

    return [...directories];
}

export function desktopCodex(): string {

    let found = '';
    let newest = -1;
    const bin = win32.join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');

    if (isLocalPath(bin)) {
        let children: string[] = [];

        try {
            if (lstatSync(bin).isDirectory()) {
                children = readdirSync(bin);
            }
        } catch {
            // 桌面版不是必需依赖。
        }

        for (const hash of children) {
            if (!/^[a-f\d]{8,64}$/i.test(hash)) {
                continue;
            }

            try {
                const directory = win32.join(bin, hash);

                if (!lstatSync(directory).isDirectory()) {
                    continue;
                }

                const path = executablePath(win32.join(directory, 'codex.exe'));
                const file = lstatSync(path);

                if (file.isFile()) {
                    if (file.mtimeMs > newest) {
                        newest = file.mtimeMs;
                        found = path;
                    }
                }
            } catch {
                // 安装更新可能已移除旧版本。
            }
        }
    }

    return found;
}

function findFile(name: string, directories: string[]): string {

    let found = '';

    for (const directory of directories) {
        try {
            const path = executablePath(win32.join(directory, name));
            const file = lstatSync(path, { throwIfNoEntry: false });

            if (file !== undefined) {
                if (file.isFile()) {
                    found = discoverableEntry(path);

                    if (found) {
                        break;
                    }
                }
            }
        } catch {
            // PATH 中的单个目录可能没有读取权限。
        }
    }

    return found;
}

function findCodex(directories: string[]): string {

    let found = '';

    // 按目录顺序匹配原生程序和 @openai/codex 的 npm 入口，同一目录仍优先 exe。
    for (const directory of directories) {
        found = findFile('codex.exe', [directory]);

        if (found) {
            break;
        }

        const launcher = findFile('codex.cmd', [directory]);

        if (isNpmCodex(launcher)) {
            found = launcher;
            break;
        }
    }

    return found;
}

export function locate(template: CliTemplate, directories: string[], bSystem = true): string {

    let found = '';
    const command = template.aliases[0];

    if (command) {
        if (template.key === 'codex') {
            found = findCodex(directories);
        } else {
            found = findFile(command + '.exe', directories);
        }

        if (!found) {
            if (bSystem) {
                if (template.key === 'codex') {
                    found = desktopCodex();
                } else {
                    const path = desktopLauncher(template.key);

                    if (path) {
                        found = findFile(win32.basename(path), [win32.dirname(path)]);
                    }
                }
            }
        }

        if (!found) {
            found = findFile(command + '.cmd', directories);
        }
    }

    return found;
}

function identify(query: string, templates: CliTemplate[]): CliTemplate {

    const key = query.toLowerCase().replace(/\.(?:cmd|exe)$/i, '').replace(/[-_\s]+/g, ' ');
    let match = templates[templates.length - 1];

    for (const item of templates) {
        if (item.aliases.includes(key)) {
            match = item;
            break;
        }
    }

    return match;
}

export function propose(query: string, templates: CliTemplate[]): CliProposal {

    const input = query.trim().replace(/^"(.*)"$/, '$1');
    let message = '';
    let config = templates[templates.length - 1].config;

    if (isLocalPath(input)) {
        if (/\.(exe|cmd)$/i.test(input)) {
            config = identify(win32.basename(input), templates).config;
            config.executable = executablePath(input);
        } else {
            const matches: CliConfig[] = [];

            for (const item of templates) {
                const path = locate(item, [input], false);

                if (path) {
                    matches.push({ ...item.config, executable: path });
                }
            }

            if (matches.length > 0) {
                config = matches[0];
            }

            if (matches.length > 1) {
                message = '目录包含多个入口，已选择第一个。可输入完整路径指定其他入口。';
            }
        }
    } else {
        const item = identify(input, templates);
        config = item.config;
        config.executable = locate(item, searchDirectories());

        if (!config.executable) {
            if (item.key !== 'custom') {
                message = '已匹配模板，未找到本机入口，请补全路径。';
            }
        }
    }

    if (!message) {
        const found = '已填入候选入口，请确认来源、检查参数并验证模型。';
        const missing = '未识别入口，请手动选择模板或补全自定义 CLI。';
        message = config.executable ? found : missing;
    }

    if (config.template === 'dsh') {
        message += ' 桌面版保存后点击本机检查，即可读取 Harness 的默认模型并自动配置。';
    }

    return { config, message };
}
