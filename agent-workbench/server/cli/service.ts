import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { SampleDirectory } from './workspace.js';
import { choiceKey, chooseModel, compatibleExecution, sameExecution, taskOptions, type CliModel } from '../../shared/cli.js';
import type { CliBinding, CliCheck, CliChoice, CliConfig, CliEntry, CliOverview, CliReceipt, Verification } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import { checkPair, failureMessage, verifyTarget, type Target } from './assessment.js';
import { assist } from './assist.js';
import { readOptions, validateOptions } from './options.js';
import { CliRegistry } from './registry.js';
import { probeCli } from './runner.js';
import { bundledCodexModels, cliTemplates } from './templates.js';
import { cliLimits } from '../../shared/timeouts.js';
import { WorkbenchStore } from '../store.js';
import type { ExecutionOutput } from '../output.js';
import { movedDesktopPath, signedCodex } from './desktop.js';
import { harnessCandidate, readHarnessProfile } from './dsh.js';
import { readAntigravityCatalog } from './antigravity.js';
import { assertRole, HostCatalog, type HostModels } from './host.js';
import { supportsCodeBuddyAcp } from './acp.js';

type Fields = Record<string, unknown>;

interface CheckOptions {
    bReadCatalog?: boolean;

    bVerifying?: boolean;
}

function choiceFields(value: unknown): CliChoice {

    if (typeof value !== 'object' || value === null) {
        throw new Problem(400, '请选择已保存的 CLI 和模型。');
    }

    const data = value as Fields;

    if (typeof data.id !== 'string' || typeof data.revision !== 'number') {
        throw new Problem(400, '缺少 CLI 编号和配置版本。');
    }

    if (typeof data.provider !== 'string' || typeof data.model !== 'string') {
        throw new Problem(400, '请指定模型服务商和模型。');
    }

    if (!Number.isSafeInteger(data.revision) || data.revision < 1) {
        throw new Problem(400, '请指定正确的 CLI 配置版本。');
    }

    return {
        id: data.id, revision: data.revision, provider: data.provider, model: data.model,
        ...readOptions(data)
    };
}

// 自动保存只记录选择。即使全局配置刚刚更新，也要保留正在填写的正文。
export function readChoices(input: unknown): CliChoice[] {

    const choices = new Map<string, CliChoice>();

    if (input !== undefined) {
        if (!Array.isArray(input)) {
            throw new Problem(400, '模型选择必须为列表。');
        }

        for (const item of input) {
            const choice = choiceFields(item);
            const key = choiceKey(choice);
            const previous = choices.get(key);

            if (previous) {
                if (!isDeepStrictEqual(previous, choice)) {
                    throw new Problem(400, '同一 CLI 模型只能选择一组运行设置。');
                }
            }

            choices.set(key, choice);
        }
    }

    const selected = Array.from(choices.values());

    if (selected.length > 0) {
        if (selected[0].bExecutor) {
            throw new Problem(400, '首位成员必须是主 Agent，请重新选择执行成员。');
        }
    }

    return selected;
}

function searchText(data: Fields): string {

    if (typeof data.query !== 'string') {
        throw new Problem(400, '请输入程序名或路径。');
    }

    const query = data.query.trim();

    if (!query) {
        throw new Problem(400, '请输入程序名或路径。');
    }

    return query;
}

function matchingVerification(choice: CliModel, item: Verification): boolean {

    return item.provider === choice.provider && item.model === choice.model;
}

function checkMapping(config: CliConfig, help: string): string {

    const supported = new Set(help.match(/--?[A-Za-z][A-Za-z\d-]*/g));
    const missing = new Set<string>();

    for (const arg of [...config.runArgs, ...config.resumeArgs]) {
        if (/^--?[A-Za-z]/.test(arg)) {
            if (!supported.has(arg.split('=')[0])) {
                missing.add(arg);
            }
        }
    }

    let message = '';

    if (missing.size > 0) {
        if (config.format === 'dsh') {
            message = '当前 Harness 缺少只读调用或续接选项，请更新桌面版后重新扫描。';
        } else {
            message = '本机帮助未列出 ' + Array.from(missing).join('、') + '，请核对参数。';
        }
    }

    return message;
}

async function inspect(source: CliConfig, signal: AbortSignal, bReadCatalog = false) {

    let config = harnessCandidate(source);
    let catalog;
    const result: CliCheck = { bReady: false, version: '', message: '', checkedAt: '' };

    try {
        await using dir = new SampleDirectory('probe');
        const { version, help } = await probeCli(config, dir.path, signal);
        const number = /\bv?(\d+\.\d+[\w.+-]*)/i.exec(version);
        result.version = number ? number[1].slice(0, 64) : '';

        if (!result.version) {
            throw new Problem(422, '未能识别 CLI 版本号。');
        }

        const issue = checkMapping(config, help);

        if (config.format === 'dsh') {
            if (issue) {
                result.message = issue;
            } else {
                const profile = await readHarnessProfile(config, dir.path, signal);
                const old = config.models[0];
                const selected = profile.models[0];

                if (old && selected) {
                    if (old.agentName) {
                        selected.agentName = old.agentName;
                    }
                }

                config = { ...config, models: profile.models };
                result.bReady = !profile.issue;
                result.bNeedsConfiguration = Boolean(profile.issue);
                result.message = profile.issue || '已读取 Harness 默认模型，已配置只读调用和会话续接。';
            }
        } else if (!config.runArgs.includes('{model}')) {
            result.bNeedsConfiguration = true;
            result.message = '已读取版本和帮助。请配置能用 {model} 指定模型的非交互命令，再进行验证。';
        } else if (issue) {
            result.message = issue;
        } else if (config.template === 'antigravity') {
            // agy models 可能联网，仅响应用户主动发起的扫描和本机检查。
            if (bReadCatalog) {
                const listing = await readAntigravityCatalog(config.executable, help, dir.path, signal);
                catalog = listing.models;
                result.message = listing.message;
                result.bReady = config.models.length > 0 || catalog.length > 0;
            } else {
                result.bReady = config.models.length > 0;
                result.message = result.bReady ? '程序版本、帮助和运行选项已核对。' : '请扫描本机获取 Antigravity 模型。';
            }

            result.bNeedsConfiguration = !result.bReady;
        } else {
            result.bReady = true;
            result.message = '程序版本、帮助和运行选项已核对。';

            if (bReadCatalog) {
                if (config.template === 'codex') {
                    catalog = await bundledCodexModels(config.executable, dir.path, signal);

                    if (catalog.length > 0) {
                        result.message = '已核对 npm 版 Codex 和内置模型清单，账号能否调用以验证结果为准。';
                    }
                }
            }
        }
    } catch (error) {
        signal.throwIfAborted();
        result.message = failureMessage(error);
    }

    result.checkedAt = new Date().toISOString();

    if (!result.bReady && !result.bNeedsConfiguration) {
        config = source;
    }

    return { config, check: result, catalog };
}

export class CliService {
    public readonly bCodeBuddyAcp: boolean;

    private readonly host: HostCatalog;

    private readonly registry: CliRegistry;

    private readonly receiptPath: string;

    private readonly verifying = new Set<string>();

    private readonly rechecks = new Map<string, Promise<CliEntry>>();

    private readonly initial: CliConfig[] = [];

    public constructor(
        savedRoot: string, private readonly store = new WorkbenchStore(savedRoot),
        private readonly desktop = { movedDesktopPath, signedCodex }, models?: HostModels
    ) {

        const bFirst = !existsSync(join(savedRoot, 'Core', 'cli-configs.json'));
        const mode = process.env.AWB_COMMUNICATION;
        this.bCodeBuddyAcp = mode === undefined ? Boolean(models) : mode === 'codebuddy-acp';
        this.registry = new CliRegistry(savedRoot);
        this.host = new HostCatalog(savedRoot, models);
        this.receiptPath = join(savedRoot, 'Core', 'last-handoff.json');

        if (bFirst) {
            for (const { config } of this.registry.overview().entries) {
                this.initial.push(config);
            }
        }
    }

    public async initialize(signal: AbortSignal): Promise<void> {

        try {
            await this.refreshHost(signal);
        } catch {
            if (!signal.aborted) {
                console.warn('未能读取宿主模型，请刷新目录。');
            }
        }

        try {
            await this.refreshDesktop(signal);
        } catch {
            if (!signal.aborted) {
                console.warn('未能更新 Codex 桌面版路径，请在 CLI 管理中检查。');
            }
        }

        for (const config of this.initial) {
            if (signal.aborted) {
                break;
            }

            try {
                await this.check(config, signal);
            } catch {
                if (!signal.aborted) {
                    console.warn('首次检查未能保存，请在 CLI 管理中重新检查', config.template);
                }
            }
        }
    }

    public overview(): CliOverview {

        const overview = this.registry.overview();

        if (this.bCodeBuddyAcp) {
            for (const { config } of overview.entries) {
                for (const model of config.models) {
                    if (supportsCodeBuddyAcp(config, model)) {
                        model.bCodeBuddyAcp = true;
                    }
                }
            }
        }

        overview.entries.push(...this.host.overview());

        return { ...overview, bSupportsTaskOptions: true };
    }

    public async refreshHost(signal: AbortSignal): Promise<void> {

        await this.host.refresh(signal);
    }

    public assertRoles(choices: CliChoice[], bProject: boolean): void {

        for (const [index, choice] of choices.entries()) {
            if (choice.id.startsWith('host-')) {
                const { config } = this.target(choice);
                assertRole(config, index === 0, Boolean(choice.bExecutor), bProject);
            }
        }
    }

    private async refreshDesktop(signal: AbortSignal): Promise<Set<string>> {

        const excluded = new Set<string>();

        for (const { config } of this.registry.overview().entries) {
            signal.throwIfAborted();
            const path = this.desktop.movedDesktopPath(config);

            if (path) {
                try {
                    await this.relocateDesktop(config, path, signal);
                } catch {
                    signal.throwIfAborted();
                    // 单个入口失败不能阻断其他 CLI，也不能让普通扫描再次尝试启动待核对的程序。
                    excluded.add(config.executable.toLowerCase());
                    excluded.add(path.toLowerCase());
                    console.warn('未能迁移桌面版 Codex，已保留原配置。', config.id);
                }
            }
        }

        return excluded;
    }

    private async confirmPublisher(path: string, signal: AbortSignal): Promise<void> {

        const bSigned = await this.desktop.signedCodex(path, signal);
        signal.throwIfAborted();

        if (!bSigned) {
            throw new Problem(422, '无法确认新版 Codex 的 OpenAI 签名，请在 CLI 管理中核对安装来源。');
        }
    }

    private async relocateDesktop(config: CliConfig, path: string, signal: AbortSignal): Promise<CliEntry> {

        await this.confirmPublisher(path, signal);
        const { check } = await inspect({ ...config, executable: path }, signal);
        signal.throwIfAborted();

        if (!check.bReady) {
            throw new Problem(422, '新版 Codex 未通过本机检查。' + check.message);
        }

        if (this.desktop.movedDesktopPath(config) !== path) {
            throw new Problem(409, '检查期间 Codex 安装目录已变化，请稍后重试。');
        }

        // 启动检查和多份任务可能同时发现更新。后到的检查不得清空刚生成的验证结果。
        let entry = this.registry.get(config.id);

        if (entry.config.revision === config.revision) {
            entry = this.registry.relocateDesktop(config, path, check);
        } else if (!compatibleExecution({ ...config, executable: path }, entry)) {
            throw new Problem(409, '检查期间 CLI 配置已修改，请刷新后重试。');
        }

        return entry;
    }

    private async desktopEntry(config: CliConfig, path: string, signal: AbortSignal): Promise<CliEntry> {

        let entry = this.registry.get(config.id);
        const updated = { ...config, executable: entry.config.executable };

        if (!compatibleExecution(updated, entry)) {
            throw new Problem(409, 'CLI 调用配置已更改，请用当前配置重新提交需求。');
        }

        if (entry.config.executable === path) {
            await this.confirmPublisher(path, signal);
            entry = this.get(config.id, entry.config.revision);
        } else if (this.desktop.movedDesktopPath(entry.config) === path) {
            entry = await this.relocateDesktop(entry.config, path, signal);
        } else {
            throw new Problem(409, 'CLI 路径已更改，请用当前配置重新提交需求。');
        }

        return entry;
    }

    private async recheckModel(choice: CliChoice, signal: AbortSignal): Promise<CliEntry> {

        const key = choiceKey(choice);
        const running = this.rechecks.get(key);
        let entry: CliEntry;

        if (running) {
            // 并行恢复同一模型只发送一次随机校验码，等待者可单独中断。
            const cancelled = Promise.withResolvers<never>();
            const listener = addAbortListener(signal, cancelled.reject.bind(null, new Error('CLI 已取消')));

            try {
                entry = await Promise.race([running, cancelled.promise]);
            } finally {
                listener[Symbol.dispose]();
            }
        } else {
            const pending = this.verify(choice, signal);
            this.rechecks.set(key, pending);

            try {
                entry = await pending;
            } finally {
                this.rechecks.delete(key);
            }
        }

        return entry;
    }

    public async prepareBinding(binding: CliBinding, signal: AbortSignal): Promise<CliBinding> {

        const { config, verification } = binding;
        signal.throwIfAborted();

        if (!verification.bPassed) {
            throw new Problem(409, '模型未通过验证，无法执行。');
        }

        const path = this.desktop.movedDesktopPath(config);
        let selected = binding;

        if (config.source) {
            this.checkBinding(binding);
            selected = { ...binding, config: this.get(config.id, config.revision).config };
        } else if (path) {
            const entry = await this.desktopEntry(config, path, signal);
            selected = { ...binding, config: { ...config, executable: path, revision: entry.config.revision } };
            const current = entry.verifications.find(matchingVerification.bind(null, verification));

            if (!current) {
                // 用户明确启动或继续时才按需复验。复验仅使用随机校验码，不发送项目材料。
                const choice = chooseModel(entry.config, verification);
                const checked = await this.recheckModel(choice, signal);
                const receipt = checked.verifications.find(matchingVerification.bind(null, verification));

                if (!receipt) {
                    throw new Problem(409, '未找到新版 Codex 的模型验证结果，请重新验证。');
                }

                if (!receipt.bPassed) {
                    throw new Problem(422, 'Codex 更新后模型复验失败。' + receipt.message);
                }
            }
        }

        signal.throwIfAborted();
        this.checkBinding(selected);

        return selected;
    }

    public cachedBinding(choice: CliChoice): CliBinding {

        const { config } = this.target(choice);
        validateOptions(config, choice, choice, cliTemplates());
        const entry = this.get(choice.id, choice.revision);
        const verification = entry.verifications.find(matchingVerification.bind(null, choice));

        if (!verification) {
            throw new Problem(409, '所选模型尚未验证，未启动任何调用。');
        }

        const binding = { config, verification, ...taskOptions(choice) };
        this.checkBinding(binding);

        return binding;
    }

    public checkBinding(binding: CliBinding): void {

        const { config, verification } = binding;
        const entry = this.lookup(config.id);

        if (!compatibleExecution(config, entry)) {
            throw new Problem(409, 'CLI 调用配置已更改，请用当前配置重新提交需求。');
        }

        const current = entry.verifications.find(matchingVerification.bind(null, verification));

        if (!current) {
            throw new Problem(409, '模型验证已失效，请在 CLI 管理中重新验证。');
        }

        if (    !current.bPassed
            ||  !verification.bPassed) {
            throw new Problem(409, '模型未通过验证，无法执行。');
        }

        if (current.actualModel !== verification.actualModel) {
            throw new Problem(409, '实际模型已改变，请重新提交需求。');
        }
    }

    public receipt(): unknown {

        const file = lstatSync(this.receiptPath, { throwIfNoEntry: false });
        let result = null;

        if (file) {
            if (!file.isFile()) {
                throw new Problem(422, '无法读取上次交接记录。');
            }

            if (file.size > 64000) {
                throw new Problem(422, '无法读取上次交接记录。');
            }

            result = JSON.parse(readFileSync(this.receiptPath, 'utf8'));
        }

        return result;
    }

    private lookup(id: string): CliEntry {

        let entry: CliEntry;

        if (id.startsWith('host-')) {
            entry = this.host.get(id);
        } else {
            entry = this.registry.get(id);
        }

        return entry;
    }

    private get(id: unknown, revision: unknown): CliEntry {

        if (typeof id !== 'string') {
            throw new Problem(400, '请指定配置编号。');
        }

        const entry = this.lookup(id);

        if (entry.config.revision !== revision) {
            throw new Problem(409, '配置已修改，请刷新列表后重试。');
        }

        return entry;
    }

    private target(choice: CliChoice): Target {

        const { config } = this.get(choice.id, choice.revision);
        let bFound = false;

        for (const item of config.models) {
            if (item.provider === choice.provider && item.model === choice.model) {
                bFound = true;
                break;
            }
        }

        if (!bFound) {
            throw new Problem(400, '所选模型不属于此配置。');
        }

        return { config, choice };
    }

    private async check(config: CliConfig, signal: AbortSignal, options: CheckOptions = {}): Promise<CliEntry> {

        const { config: candidate, check, catalog } = await inspect(config, signal, options.bReadCatalog);
        signal.throwIfAborted();
        let update;

        if (!sameExecution(config, candidate)) {
            if (options.bVerifying) {
                check.bReady = false;
                check.message = 'Harness 默认模型或配置已变化，请重新扫描本机并验证。';
            } else {
                update = candidate;
            }
        }

        return this.registry.checked(config.id, config.revision, check, update, catalog);
    }

    public async scan(signal: AbortSignal): Promise<CliOverview> {

        await this.refreshHost(signal);
        const excluded = await this.refreshDesktop(signal);
        const { entries } = this.registry.scan(excluded);

        for (const entry of entries) {
            signal.throwIfAborted();

            if (excluded.has(entry.config.executable.toLowerCase())) {
                continue;
            }

            if (entry.config.template !== 'custom') {
                await this.check(entry.config, signal, { bReadCatalog: true });
            }
        }

        return this.overview();
    }

    private async verify(
        choice: CliChoice, signal: AbortSignal, limits = cliLimits('verification', this.store.readSettings().timeouts),
        output?: ExecutionOutput
    ): Promise<CliEntry> {

        const target = this.target(choice);
        const key = choiceKey(choice);

        if (this.verifying.has(key)) {
            throw new Problem(409, '该组合正在验证中，请稍后刷新。');
        }

        this.verifying.add(key);
        let entry: CliEntry;

        try {
            if (target.config.source) {
                entry = this.get(choice.id, choice.revision);
            } else {
                entry = await this.check(target.config, signal, { bVerifying: true });
            }

            let result: Verification;

            if (entry.check.bReady) {
                result = await verifyTarget(target, signal, limits, output);

                if (!result.bPassed) {
                    if (target.config.template === 'codex') {
                        result.message = 'Codex ' + entry.check.version + ' · ' + result.message;
                    }
                }
            } else {
                result = {
                    model: choice.model, provider: choice.provider, checkedAt: entry.check.checkedAt,
                    bPassed: false, bSession: false, actualModel: '', message: entry.check.message
                };
            }

            signal.throwIfAborted();
            const current = this.get(choice.id, choice.revision).check;

            if (current.version !== entry.check.version) {
                throw new Problem(409, '检查期间 CLI 版本发生变化，请重新验证。');
            }

            if (current.bReady !== entry.check.bReady) {
                throw new Problem(409, '检查期间 CLI 可用性发生变化，请重新验证。');
            }

            if (target.config.source) {
                entry = this.host.verified(choice.id, result);
            } else {
                entry = this.registry.verified(choice.id, choice.revision, result);
            }
        } finally {
            this.verifying.delete(key);
        }

        return entry;
    }

    public async bindings(
        input: unknown, signal: AbortSignal, onProgress?: (results: CliBinding[]) => void, output?: ExecutionOutput
    ): Promise<CliBinding[]> {

        const choices = readChoices(input);
        const bindings: CliBinding[] = [];
        const templates = cliTemplates();
        const limits = cliLimits('verification', this.store.readSettings().timeouts);

        this.assertRoles(choices, false);

        for (const choice of choices) {
            const { config } = this.target(choice);
            validateOptions(config, choice, choice, templates);
        }

        for (const choice of choices) {
            signal.throwIfAborted();

            let entry = this.get(choice.id, choice.revision);
            let verification = entry.verifications.find(matchingVerification.bind(null, choice));

            if (!verification || !verification.bPassed) {
                entry = await this.verify(choice, signal, limits, output);
                verification = entry.verifications.find(matchingVerification.bind(null, choice));
            }

            if (!verification) {
                throw new Problem(409, '验证状态已改变，请重新选择模型。');
            }

            bindings.push({ config: entry.config, verification, ...taskOptions(choice) });

            if (onProgress) {
                onProgress(structuredClone(bindings));
            }
        }

        // 版本探测或并发复验可能清空或替换旧回执，不能用新结果覆盖本轮记录。
        for (const [index, choice] of choices.entries()) {
            const entry = this.get(choice.id, choice.revision);
            const verification = entry.verifications.find(matchingVerification.bind(null, choice));

            if (!isDeepStrictEqual(verification, bindings[index].verification)) {
                throw new Problem(409, '验证状态已改变，请重新选择模型。');
            }
        }

        return bindings;
    }

    private async pair(data: Fields, signal: AbortSignal): Promise<CliReceipt> {

        const author = this.target(choiceFields(data.author));
        const reviewer = this.target(choiceFields(data.reviewer));

        if (author.config.source || reviewer.config.source) {
            throw new Problem(422, '文件交接需要可读取本地文件的 CLI。宿主模型仅能接收工作台提供的材料。');
        }

        const before = [
            this.get(author.config.id, author.config.revision).check,
            this.get(reviewer.config.id, reviewer.config.revision).check
        ];
        const result = await checkPair(author, reviewer, signal);

        signal.throwIfAborted();
        const targets = [author, reviewer];

        for (const [index, target] of targets.entries()) {
            const current = this.get(target.config.id, target.config.revision);

            if (before[index].version !== current.check.version) {
                throw new Problem(409, 'CLI 版本已变化，交接结果不再适用。');
            }
        }

        if (result.bPassed) {
            for (const [index, target] of targets.entries()) {
                this.registry.verified(target.config.id, target.config.revision, result.confirmations[index]);
            }
        }

        const temporary = this.receiptPath + '.' + randomUUID() + '.tmp';
        const record = { ...result, checkedAt: new Date().toISOString(), author: author.choice, reviewer: reviewer.choice };
        writeFileSync(temporary, JSON.stringify(record, null, 2), { flag: 'wx', flush: true });
        renameSync(temporary, this.receiptPath);

        return result;
    }

    public async handle(path: string, data: Fields, signal: AbortSignal): Promise<unknown> {

        let result: unknown = {};

        if (path === '/api/cli/scan') {
            result = await this.scan(signal);
        } else if (path === '/api/cli/save') {
            result = this.registry.save(data);
        } else if (path === '/api/cli/suggest') {
            result = this.registry.suggest(searchText(data));
        } else if (path === '/api/cli/remove') {
            const { config } = this.get(data.id, data.revision);
            this.registry.remove(config.id, config.revision);
        } else if (path === '/api/cli/check') {
            const { config } = this.get(data.id, data.revision);

            if (config.source) {
                await this.refreshHost(signal);
                result = this.get(config.id, config.revision);
            } else {
                result = await this.check(config, signal, { bReadCatalog: true });
            }
        } else if (path === '/api/cli/verify') {
            result = await this.verify(choiceFields(data.choice), signal);
        } else if (path === '/api/cli/pair') {
            result = await this.pair(data, signal);
        } else if (path === '/api/cli/assist') {
            const agent = this.target(choiceFields(data.choice));

            if (agent.config.source) {
                throw new Problem(422, '配置助手需要读取本地材料，请使用可读取文件的 CLI。');
            }

            const proposal = this.registry.suggest(searchText(data));
            result = await assist(agent, proposal, this.overview().templates, signal);
        } else {
            throw new Problem(404, '未知的 CLI 操作。');
        }

        return result;
    }
}
