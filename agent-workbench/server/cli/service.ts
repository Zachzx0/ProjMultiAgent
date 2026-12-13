import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { SampleDirectory } from './workspace.js';
import { sameExecution, type CliModel } from '../../shared/cli.js';
import type { CliBinding, CliCheck, CliChoice, CliConfig, CliEntry, CliOverview, CliReceipt, Verification } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import { checkPair, failureMessage, verifyTarget, type Target } from './assessment.js';
import { assist } from './assist.js';
import { CliRegistry } from './registry.js';
import { probeCli } from './runner.js';
import { cliLimits } from '../../shared/timeouts.js';
import { WorkbenchStore } from '../store.js';
import type { ExecutionOutput } from '../output.js';

type Fields = Record<string, unknown>;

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

    return { id: data.id, revision: data.revision, provider: data.provider, model: data.model };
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
            choices.set(JSON.stringify(choice), choice);
        }
    }

    return Array.from(choices.values());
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

    if (!config.runArgs.includes('{model}')) {
        message = '尚未配置包含 {model} 的非交互命令。';
    } else if (missing.size > 0) {
        message = '本机帮助未列出 ' + Array.from(missing).join('、') + '，请核对参数。';
    }

    return message;
}

async function inspect(config: CliConfig, signal: AbortSignal): Promise<CliCheck> {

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
        result.bReady = issue === '';
        result.message = issue || '程序版本、帮助和运行选项已核对。';
    } catch (error) {
        signal.throwIfAborted();
        result.message = failureMessage(error);
    }

    result.checkedAt = new Date().toISOString();

    return result;
}

export class CliService {
    private readonly registry: CliRegistry;

    private readonly receiptPath: string;

    private readonly verifying = new Set<string>();

    private readonly initial: CliConfig[] = [];

    public constructor(savedRoot: string, private readonly store = new WorkbenchStore(savedRoot)) {

        const bFirst = !existsSync(join(savedRoot, 'Core', 'cli-configs.json'));
        this.registry = new CliRegistry(savedRoot);
        this.receiptPath = join(savedRoot, 'Core', 'last-handoff.json');

        if (bFirst) {
            for (const { config } of this.registry.overview().entries) {
                this.initial.push(config);
            }
        }
    }

    public async initialize(signal: AbortSignal): Promise<void> {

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

        return this.registry.overview();
    }

    public checkBinding(binding: CliBinding): void {

        const { config, verification } = binding;
        const entry = this.registry.get(config.id);

        if (!sameExecution(config, entry.config)) {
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

    private get(id: unknown, revision: unknown): CliEntry {

        if (typeof id !== 'string') {
            throw new Problem(400, '请指定配置编号。');
        }

        const entry = this.registry.get(id);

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

    private async check(config: CliConfig, signal: AbortSignal): Promise<CliEntry> {

        const result = await inspect(config, signal);
        signal.throwIfAborted();

        return this.registry.checked(config.id, config.revision, result);
    }

    public async scan(signal: AbortSignal): Promise<CliOverview> {

        const { entries } = this.registry.scan();

        for (const entry of entries) {
            signal.throwIfAborted();

            if (entry.config.template !== 'custom') {
                await this.check(entry.config, signal);
            }
        }

        return this.overview();
    }

    private async verify(
        choice: CliChoice, signal: AbortSignal, limits = cliLimits('verification', this.store.readSettings().timeouts),
        output?: ExecutionOutput
    ): Promise<CliEntry> {

        const target = this.target(choice);
        const key = JSON.stringify(choice);

        if (this.verifying.has(key)) {
            throw new Problem(409, '该组合正在验证中，请稍后刷新。');
        }

        this.verifying.add(key);
        let entry: CliEntry;

        try {
            entry = await this.check(target.config, signal);
            let result: Verification;

            if (entry.check.bReady) {
                result = await verifyTarget(target, signal, limits, output);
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

            entry = this.registry.verified(choice.id, choice.revision, result);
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
        const limits = cliLimits('verification', this.store.readSettings().timeouts);

        for (const choice of choices) {
            this.target(choice);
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

            bindings.push({ config: entry.config, verification });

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
            result = await this.check(config, signal);
        } else if (path === '/api/cli/verify') {
            result = await this.verify(choiceFields(data.choice), signal);
        } else if (path === '/api/cli/pair') {
            result = await this.pair(data, signal);
        } else if (path === '/api/cli/assist') {
            const agent = this.target(choiceFields(data.choice));
            const proposal = this.registry.suggest(searchText(data));
            result = await assist(agent, proposal, this.overview().templates, signal);
        } else {
            throw new Problem(404, '未知的 CLI 操作。');
        }

        return result;
    }
}
