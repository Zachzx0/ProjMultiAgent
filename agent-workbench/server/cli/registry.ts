import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { CliCheck, CliConfig, CliEntry, CliModel, CliOverview, CliProposal, CliTemplate, Verification } from '../../shared/cli.js';
import { sameExecution } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import { maxCliModels, validateConfig } from './config.js';
import { discoverableEntry, isNpmCodex } from './process.js';
import { cliTemplates, locate, propose, searchDirectories } from './templates.js';

export { validateConfig };

function freshEntry(config: CliConfig): CliEntry {

    const check = { bReady: false, version: '', message: '尚未检查', checkedAt: '' };

    return { config, check, verifications: [] };
}

function sameModel(left: CliModel, right: CliModel): boolean {

    return left.model === right.model && left.provider === right.provider;
}

function samePath(path: string, entry: CliEntry): boolean {

    const saved = entry.config.executable;
    let bSame = saved.toLowerCase() === path.toLowerCase();

    if (!bSame) {
        if (/\\(?:agy|dsh)\.cmd$/i.test(saved)) {
            bSame = discoverableEntry(saved).toLowerCase() === path.toLowerCase();
        }
    }

    return bSame;
}

function requireEntry(entries: CliEntry[], id: string): CliEntry {

    let result;

    for (const entry of entries) {
        if (entry.config.id === id) {
            result = entry;
            break;
        }
    }

    if (result === undefined) {
        throw new Problem(404, 'CLI 配置不存在。');
    }

    return result;
}

function current(entries: CliEntry[], id: string, revision: number): CliEntry {

    const entry = requireEntry(entries, id);

    if (entry.config.revision !== revision) {
        throw new Problem(409, 'CLI 配置已变更，请刷新后重试。');
    }

    return entry;
}

function validateReceipt(receipt: CliCheck): void {

    if (receipt.bNeedsConfiguration !== undefined) {
        if (typeof receipt.bNeedsConfiguration !== 'boolean') {
            throw new Error();
        }
    }

    if (typeof receipt.bReady !== 'boolean' || typeof receipt.version !== 'string') {
        throw new Error();
    }

    if (typeof receipt.checkedAt !== 'string' || typeof receipt.message !== 'string') {
        throw new Error();
    }
}

function validateVerification(config: CliConfig, result: Verification): void {

    if (typeof result.bPassed !== 'boolean' || typeof result.bSession !== 'boolean') {
        throw new Error();
    }

    if (    typeof result.checkedAt !== 'string'
        ||  typeof result.message !== 'string'
        ||  typeof result.actualModel !== 'string') {
        throw new Error();
    }

    if (!config.models.some(sameModel.bind(null, result))) {
        throw new Problem(400, '验证结果与配置中的模型不匹配。');
    }
}

function readEntries(path: string): CliEntry[] {

    const entries: CliEntry[] = [];
    const ids = new Set<string>();

    try {
        const file = lstatSync(path);

        if (!file.isFile()) {
            throw new Error();
        }

        if (file.nlink !== 1) {
            throw new Error();
        }

        const data = JSON.parse(readFileSync(path, 'utf8'));

        if (data.schema !== 1) {
            throw new Error();
        }

        if (!Array.isArray(data.entries)) {
            throw new Error();
        }

        for (const item of data.entries) {
            const config = validateConfig(item.config);

            if (!config.id) {
                throw new Error();
            }

            if (ids.has(config.id)) {
                throw new Error();
            }

            ids.add(config.id);
            validateReceipt(item.check);

            if (!Array.isArray(item.verifications)) {
                throw new Error();
            }

            for (const result of item.verifications) {
                validateVerification(config, result);
            }

            const entry: CliEntry = { config, check: item.check, verifications: item.verifications };
            const base = item.catalogBaseRevision;

            if (base !== undefined) {
                if (    config.template !== 'codex'
                    &&  config.template !== 'antigravity') {
                    throw new Error();
                }

                if (!Number.isSafeInteger(base)) {
                    throw new Error();
                }

                if (    base < 1
                    ||  base > config.revision) {
                    throw new Error();
                }

                entry.catalogBaseRevision = base;
            }

            entries.push(entry);
        }
    } catch {
        throw new Problem(500, '无法读取 CLI 配置，请备份并检查 Saved/Core/cli-configs.json。');
    }

    return entries;
}

function catalogKey(template: string, item: CliModel): string {

    // agy 只用模型标识选择模型，已有行即使手填了其他服务商也能匹配。
    return template === 'antigravity' ? item.model : item.provider + ' ' + item.model;
}

function appendCatalog(entry: CliEntry, catalog: CliModel[]): boolean {

    const { config } = entry;
    const models = [...config.models];
    const known = new Set(models.map(catalogKey.bind(null, config.template)));

    for (const model of catalog) {
        if (models.length >= maxCliModels) {
            break;
        }

        const key = catalogKey(config.template, model);

        if (!known.has(key)) {
            known.add(key);
            models.push({ ...model });
        }
    }

    const bChanged = models.length > config.models.length;

    if (bChanged) {
        entry.catalogBaseRevision ??= config.revision;
        entry.config = validateConfig({ ...config, models, revision: config.revision + 1 });
    }

    return bChanged;
}

function appendCodexModels(overview: CliOverview, excluded: Set<string>): boolean {

    let bChanged = false;

    for (const template of overview.templates) {
        if (template.key !== 'codex') {
            continue;
        }

        for (const entry of overview.entries) {
            const { config } = entry;

            if (config.template !== 'codex') {
                continue;
            }

            if (excluded.has(config.executable.toLowerCase())) {
                continue;
            }

            if (appendCatalog(entry, template.config.models)) {
                bChanged = true;
            }
        }
    }

    return bChanged;
}

function discover(entries: CliEntry[], templates: CliTemplate[], excluded = new Set<string>()): void {

    const directories = searchDirectories();

    for (const item of templates) {
        const executable = locate(item, directories);

        if (!executable) {
            continue;
        }

        if (excluded.has(executable.toLowerCase())) {
            continue;
        }

        if (entries.some(samePath.bind(null, executable))) {
            continue;
        }

        const config = validateConfig({ ...item.config, executable, id: randomUUID(), revision: 1 });

        if (item.key === 'codex') {
            if (isNpmCodex(executable)) {
                config.name = 'Codex（npm）';
            }
        }

        entries.push(freshEntry(config));
    }
}

export class CliRegistry {
    private readonly path: string;

    public constructor(savedRoot: string) {

        if (!isAbsolute(savedRoot)) {
            throw new Problem(500, 'Saved 目录必须使用绝对路径。');
        }

        const core = join(savedRoot, 'Core');
        this.path = join(core, 'cli-configs.json');

        for (const folder of [savedRoot, core]) {
            mkdirSync(folder, { recursive: true });

            if (!lstatSync(folder).isDirectory()) {
                throw new Problem(500, 'CLI 存储路径必须为普通目录。');
            }
        }

        // 空列表也是用户已保存的状态。仅文件不存在时自动发现。
        if (lstatSync(this.path, { throwIfNoEntry: false }) === undefined) {
            const entries: CliEntry[] = [];
            discover(entries, cliTemplates());
            this.write(entries);
        }
    }

    private write(entries: CliEntry[]): void {

        const pending = this.path + '.' + randomUUID() + '.tmp';
        const data = JSON.stringify({ schema: 1, entries }, null, 2) + '\n';

        try {
            writeFileSync(pending, data, { flag: 'wx', flush: true });

            try {
                renameSync(pending, this.path);
            } catch (error) {
                unlinkSync(pending);
                throw error;
            }
        } catch {
            throw new Problem(500, '无法写入 CLI 配置，请检查磁盘空间和目录权限。');
        }
    }

    public overview(): CliOverview {

        return { entries: readEntries(this.path), templates: cliTemplates() };
    }

    public scan(excluded = new Set<string>()): CliOverview {

        const overview = this.overview();
        const size = overview.entries.length;
        const bAddedModels = appendCodexModels(overview, excluded);
        discover(overview.entries, overview.templates, excluded);

        if (    bAddedModels
            ||  overview.entries.length !== size) {
            this.write(overview.entries);
        }

        return overview;
    }

    public get(id: string): CliEntry {

        return requireEntry(readEntries(this.path), id);
    }

    public save(input: unknown): CliEntry {

        const config = validateConfig(input);
        const entries = readEntries(this.path);
        const entry = freshEntry(config);

        if (config.id) {
            const original = current(entries, config.id, config.revision);

            if (sameExecution(original.config, config)) {
                entry.check = original.check;
                entry.verifications = original.verifications;

                if (original.catalogBaseRevision !== undefined) {
                    entry.catalogBaseRevision = original.catalogBaseRevision;
                }
            }

            entries[entries.indexOf(original)] = entry;
        } else {
            config.id = randomUUID();
            entries.push(entry);
        }

        config.revision++;
        this.write(entries);

        return entry;
    }

    public remove(id: string, revision: number): void {

        const entries = readEntries(this.path);
        const entry = current(entries, id, revision);
        entries.splice(entries.indexOf(entry), 1);
        this.write(entries);
    }

    public relocateDesktop(source: CliConfig, executable: string, check: CliCheck): CliEntry {

        const entries = readEntries(this.path);
        const entry = current(entries, source.id, source.revision);

        if (!sameExecution(source, entry.config)) {
            throw new Problem(409, '检查期间 CLI 配置已修改，请刷新后重试。');
        }

        validateReceipt(check);

        if (!check.bReady) {
            throw new Problem(422, '新版 Codex 未通过本机检查。');
        }

        // 原子保存路径与对应的本机检查。新程序不能沿用旧程序的模型回执。
        entry.config = validateConfig({ ...entry.config, executable, revision: source.revision + 1 });

        // 保留任务快照所需的追加记录，草稿只能从新路径的版本起自动更新。
        if (entry.catalogBaseRevision !== undefined) {
            entry.catalogBaseRevision = entry.config.revision;
        }

        entry.check = check;
        entry.verifications = [];
        this.write(entries);

        return entry;
    }

    public suggest(query: string): CliProposal {

        if (typeof query !== 'string') {
            throw new Problem(400, 'CLI 名称或路径应为文本。');
        }

        if (query.length > 1024) {
            throw new Problem(400, '请输入不超过 1024 个字符的 CLI 名称或路径。');
        }

        return propose(query, cliTemplates());
    }

    public checked(id: string, revision: number, check: CliCheck, detected?: CliConfig, catalog?: CliModel[]): CliEntry {

        const entries = readEntries(this.path);
        const entry = current(entries, id, revision);
        validateReceipt(check);

        if (catalog) {
            if (    entry.config.template === 'antigravity'
                ||  entry.config.template === 'codex') {
                appendCatalog(entry, catalog);
            }
        }

        if (detected) {
            // 默认模型与检查结果一起持久化，不允许旧模型的验证结果跨配置沿用。
            entry.config = validateConfig({ ...detected, id, revision: revision + 1 });
            delete entry.catalogBaseRevision;
            entry.verifications = [];
        } else if (!check.bReady) {
            entry.verifications = [];
        } else if (entry.check.version !== check.version) {
            entry.verifications = [];
        }

        entry.check = check;
        this.write(entries);

        return entry;
    }

    public verified(id: string, revision: number, result: Verification): CliEntry {

        const entries = readEntries(this.path);
        const entry = current(entries, id, revision);
        validateVerification(entry.config, result);

        const index = entry.verifications.findIndex(sameModel.bind(null, result));

        if (index === -1) {
            entry.verifications.push(result);
        } else {
            entry.verifications[index] = result;
        }

        this.write(entries);

        return entry;
    }
}
