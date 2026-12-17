export interface CliModel {
    // 仅标记任务轮次可尝试的传输方式，实际使用情况以该轮回执为准。
    bCodeBuddyAcp?: boolean;

    provider: string;

    model: string;

    agentName?: string;
}

export interface ModelRoles {
    bAuthor: boolean;

    bExecutor: boolean;

    bReviewer: boolean;

    // 能否为指定项目主办或分工执行。只根据提交材料复审不要求访问项目。
    bProject: boolean;

    message: string;
}

export interface CliConfig {
    source?: string;

    roles?: ModelRoles;

    id: string;

    revision: number;

    name: string;

    template: string;

    executable: string;

    versionArgs: string[];

    helpArgs: string[];

    runArgs: string[];

    resumeArgs: string[];

    format: string;

    models: CliModel[];
}

export interface CliCheck {
    bReady: boolean;

    bNeedsConfiguration?: boolean;

    version: string;

    message: string;

    checkedAt: string;
}

export interface Verification extends CliModel {
    bPassed: boolean;

    actualModel: string;

    message: string;

    checkedAt: string;

    bSession: boolean;
}

export interface CliEntry {
    config: CliConfig;

    // 从此版本起仅扫描追加过模型，旧草稿仍可沿用原选择。
    catalogBaseRevision?: number;

    check: CliCheck;

    verifications: Verification[];
}

export interface CliTemplate {
    key: string;

    name: string;

    docs: string;

    aliases: string[];

    config: CliConfig;

    capabilities?: Record<string, CliCapabilities>;
}

export interface CliOverview {
    entries: CliEntry[];

    templates: CliTemplate[];

    bSupportsTaskOptions?: boolean;
}

export interface CliCapabilities {
    bFast: boolean;

    efforts: string[];
}

export interface CliOptions {
    bExecutor?: boolean;

    bFast?: boolean;

    effort?: string;
}

export interface CliChoice extends CliModel, CliOptions {
    id: string;

    revision: number;
}

export interface CliProposal {
    config: CliConfig;

    message: string;
}

export interface CliReceipt {
    bPassed: boolean;

    message: string;

    steps: string[];
}

export interface CliBinding extends CliOptions {
    agentId?: string;

    config: CliConfig;

    verification: Verification;
}

const standardEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
export const codexEfforts = [...standardEfforts, 'ultra', 'persistent'];

export function cliCapabilities(config: CliConfig, model: CliModel, templates: CliTemplate[] = []): CliCapabilities {

    const args = [...config.runArgs, ...config.resumeArgs];
    let capabilities: CliCapabilities = { bFast: false, efforts: [] };

    if (config.template === 'codex') {
        capabilities = { bFast: true, efforts: codexEfforts };

        for (const item of templates) {
            if (item.key !== 'codex') {
                continue;
            }

            const catalog = item.capabilities ?? {};

            if (Object.hasOwn(catalog, model.model)) {
                capabilities = catalog[model.model];
            }

            break;
        }
    } else if (config.template === 'claude') {
        capabilities.bFast = !args.includes('--settings');
        capabilities.efforts = args.includes('--effort') ? [] : standardEfforts;
    } else if (config.template === 'antigravity') {
        capabilities.efforts = args.includes('--effort') ? [] : standardEfforts;
    } else if (config.template === 'codebuddy') {
        if (!args.includes('--settings')) {
            capabilities.efforts = ['minimal', ...standardEfforts];
        }
    }

    return capabilities;
}

export function effortLabel(value: string): string {

    const label = value.charAt(0).toUpperCase() + value.slice(1);

    return value === 'xhigh' ? 'Extra High' : label;
}

export function describeOptions(options: CliOptions): string {

    let text = '';

    if (options.bFast !== undefined) {
        text = options.bFast ? ' · Fast 开启' : ' · Fast 关闭';
    }

    if (options.effort) {
        text += ' · 能力等级 ' + effortLabel(options.effort);
    }

    return text;
}

export function taskOptions(source: CliOptions): CliOptions {

    const options: CliOptions = {};

    if (source.bExecutor) {
        options.bExecutor = true;
    }

    if (source.bFast !== undefined) {
        options.bFast = source.bFast;
    }

    if (source.effort !== undefined) {
        options.effort = source.effort;
    }

    return options;
}

// 浏览器按序列化后的表单判断是否有改动，草稿和任务库使用相同字段顺序。
export function taskChoice(choice: CliChoice): CliChoice {

    const { id, revision, provider, model } = choice;

    return { id, revision, provider, model, ...taskOptions(choice) };
}

export function choiceKey(choice: CliChoice): string {

    return JSON.stringify([choice.id, choice.revision, choice.provider, choice.model]);
}

export function chooseModel(config: CliConfig, item: CliModel): CliChoice {

    return { id: config.id, revision: config.revision, provider: item.provider, model: item.model };
}

export function modelIdentity(item: CliModel): CliModel {

    return { provider: item.provider, model: item.model };
}

function executionKey(config: CliConfig): string {

    return JSON.stringify([
        config.source, config.template, config.executable, config.versionArgs, config.helpArgs,
        config.runArgs, config.resumeArgs, config.format, config.models.map(modelIdentity)
    ]);
}

export function sameExecution(left: CliConfig, right: CliConfig): boolean {

    return executionKey(left) === executionKey(right);
}

// 运行中的任务仍使用自己的快照。仅允许扫描在清单末尾新增模型，手动保存仍做完整比较。
export function compatibleExecution(previous: CliConfig, entry: CliEntry): boolean {

    const current = entry.config;
    let compared = current;

    if (    previous.template === 'codex'
        ||  previous.template === 'antigravity') {
        if (entry.catalogBaseRevision !== undefined) {
            if (current.models.length > previous.models.length) {
                compared = { ...current, models: current.models.slice(0, previous.models.length) };
            }
        }
    }

    return sameExecution(previous, compared);
}

export function agentName(config: CliConfig, selection: CliModel): string {

    let name = '';

    for (const entry of config.models) {
        if (entry.provider === selection.provider && entry.model === selection.model) {
            name = entry.agentName ?? '';
            break;
        }
    }

    return name;
}

export function describeAgent(config: CliConfig, selection: CliModel): string {

    const name = agentName(config, selection);
    const label = name ? name + ' · ' + config.name : config.name;

    return label + ' · ' + selection.provider + ' / ' + selection.model;
}
