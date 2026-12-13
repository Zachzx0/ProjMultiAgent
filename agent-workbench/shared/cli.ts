export interface CliModel {
    provider: string;

    model: string;

    agentName?: string;
}

export interface CliConfig {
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

    check: CliCheck;

    verifications: Verification[];
}

export interface CliTemplate {
    key: string;

    name: string;

    docs: string;

    aliases: string[];

    config: CliConfig;
}

export interface CliOverview {
    entries: CliEntry[];

    templates: CliTemplate[];
}

export interface CliChoice extends CliModel {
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

export interface CliBinding {
    config: CliConfig;

    verification: Verification;
}

export function chooseModel(config: CliConfig, item: CliModel): CliChoice {

    return { id: config.id, revision: config.revision, provider: item.provider, model: item.model };
}

export function modelIdentity(item: CliModel): CliModel {

    return { provider: item.provider, model: item.model };
}

function executionKey(config: CliConfig): string {

    return JSON.stringify([
        config.template, config.executable, config.versionArgs, config.helpArgs,
        config.runArgs, config.resumeArgs, config.format, config.models.map(modelIdentity)
    ]);
}

export function sameExecution(left: CliConfig, right: CliConfig): boolean {

    return executionKey(left) === executionKey(right);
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
