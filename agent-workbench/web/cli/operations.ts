import { chooseModel, describeAgent, type CliConfig, type CliEntry, type CliModel } from '../../shared/cli';
import { request } from '../api';

export type Operation = (signal: AbortSignal) => Promise<void>;

export type Run = (label: string, operation: Operation, bCancellable?: boolean) => void;

export function post<T>(path: string, data: object, signal: AbortSignal): Promise<T> {

    return request('/api/cli/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal
    });
}

export function blankConfig(): CliConfig {

    return {
        id: '', revision: 0, name: '', template: 'custom', executable: '',
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: [], resumeArgs: [],
        format: 'text', models: []
    };
}

export function modelLabel(item: CliModel): string {

    return item.provider + ' / ' + item.model;
}

export function choiceKey(config: CliConfig, model: CliModel): string {

    return JSON.stringify(chooseModel(config, model));
}

export function modelOptions(entries: CliEntry[]): Map<string, string> {

    const options = new Map<string, string>();

    for (const { config } of entries) {
        for (const model of config.models) {
            options.set(choiceKey(config, model), describeAgent(config, model));
        }
    }

    return options;
}
