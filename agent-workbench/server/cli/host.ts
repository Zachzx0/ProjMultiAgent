import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeAgent, type CliBinding, type CliConfig, type CliEntry, type CliModel,
    type ModelRoles, type Verification } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import type { CliResult } from './decode.js';
import type { OutputSink } from './process.js';
import { SilenceWatch, type ModelActivity } from './silence.js';

export interface HostRoute extends CliModel {
    source: string;

    name: string;

    roles: ModelRoles;
}

export interface HostRequest {
    model: CliModel;

    prompt: string;

    signal: AbortSignal;

    activity: () => void;

    output?: OutputSink;
}

export interface HostModels {
    list(signal: AbortSignal): Promise<HostRoute[]>;

    generate(request: HostRequest): Promise<CliResult>;
}

// 仅运行时持有服务引用。序列化后的任务必须经过当前工作台重新核对后才能调用。
const owners = new WeakMap<CliConfig, HostCatalog>();

function catalogEntry(route: HostRoute): CliEntry {

    const { provider, model, source, name, roles } = route;
    const digest = createHash('sha256').update(JSON.stringify([source, provider, model])).digest('hex');
    const bReady =    roles.bAuthor
                   || roles.bExecutor
                   || roles.bReviewer;
    const models: CliModel[] = [];

    if (model) {
        models.push({ provider, model });
    }

    const config = {
        source, name, roles, models, id: 'host-' + digest, revision: 1, template: 'host', executable: '',
        versionArgs: [], helpArgs: [], runArgs: ['{model}'], resumeArgs: [], format: 'host'
    };
    const check = { bReady, version: '', message: roles.message, checkedAt: new Date().toISOString() };

    return { config, check, verifications: [] };
}

export function assertRole(config: CliConfig, bAuthor: boolean, bExecutor: boolean, bProject: boolean): void {

    const { roles } = config;

    if (roles) {
        let bAllowed = roles.bReviewer;

        if (bAuthor) {
            bAllowed = roles.bAuthor;
        } else if (bExecutor) {
            bAllowed = roles.bExecutor;
        }

        if (!bAllowed) {
            throw new Problem(422, roles.message);
        }

        if (bProject) {
            if (bAuthor || bExecutor) {
                if (!roles.bProject) {
                    throw new Problem(422, config.name + ' 无法读取项目，请改用可读取项目的成员主办和执行，或仅让该成员复审。');
                }
            }
        }
    }
}

export function checkProjectTeam(team: CliBinding[]): void {

    for (const [index, member] of team.entries()) {
        assertRole(member.config, index === 0, Boolean(member.bExecutor), true);
    }
}

export class HostCatalog {
    private readonly root: string;

    private entries = new Map<string, CliEntry>();

    private generation = 0;

    private published = 0;

    public constructor(root: string, private readonly service?: HostModels) {

        this.root = join(root, 'Core');
    }

    public async refresh(signal: AbortSignal): Promise<void> {

        if (this.service) {
            this.generation += 1;
            const current = this.generation;
            const routes = await this.service.list(signal);
            signal.throwIfAborted();

            if (current > this.published) {
                const next = new Map<string, CliEntry>();

                for (const route of routes) {
                    const entry = catalogEntry(route);
                    const { id } = entry.config;

                    if (entry.check.bReady) {
                        entry.verifications = this.readReceipt(entry);
                    }

                    next.set(id, entry);
                }

                this.entries = next;
                this.published = current;
            }
        }
    }

    public overview(): CliEntry[] {

        return structuredClone(Array.from(this.entries.values()));
    }

    public get(id: string): CliEntry {

        const entry = this.entries.get(id);

        if (!entry) {
            throw new Problem(409, '宿主模型已移除或目录尚未加载，请刷新后重新选择。');
        }

        const snapshot = structuredClone(entry);
        owners.set(snapshot.config, this);

        return snapshot;
    }

    public verified(id: string, receipt: Verification): CliEntry {

        const entry = this.get(id);
        const path = join(this.root, id + '.json');
        const temp = path + '.' + randomUUID() + '.tmp';
        writeFileSync(temp, JSON.stringify(receipt), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temp, path);
        entry.verifications = [receipt];
        this.entries.set(id, entry);

        return structuredClone(entry);
    }

    public async run(id: string, request: HostRequest): Promise<CliResult> {

        const { check, config } = this.get(id);

        if (!this.service) {
            throw new Problem(409, '宿主模型服务不可用。');
        }

        if (!check.bReady) {
            throw new Problem(422, check.message);
        }

        const route = config.models[0];

        if (    route.provider !== request.model.provider
            ||  route.model !== request.model.model) {
            throw new Problem(409, '宿主模型路由与当前选择不符。');
        }

        request.signal.throwIfAborted();
        const result = await this.service.generate({ ...request, model: route });
        request.signal.throwIfAborted();

        if (result.actualModel !== route.model) {
            throw new Problem(422, '宿主实际绑定的模型与所选模型不一致。');
        }

        return result;
    }

    private readReceipt(entry: CliEntry): Verification[] {

        const path = join(this.root, entry.config.id + '.json');
        const items: Verification[] = [];

        try {
            const file = lstatSync(path, { throwIfNoEntry: false });

            if (file) {
                if (!file.isFile()) {
                    throw new Error('回执必须为普通文件');
                }

                if (file.size > 16000) {
                    throw new Error('回执过长');
                }

                const receipt: Verification = JSON.parse(readFileSync(path, 'utf8'));
                const { provider, model } = entry.config.models[0];

                if (    receipt.provider === provider
                    &&  receipt.model === model) {
                    if (receipt.bPassed === false) {
                        items.push(receipt);
                    } else if (receipt.bPassed === true) {
                        if (receipt.actualModel === model) {
                            items.push(receipt);
                        }
                    }
                }
            }
        } catch {
            // 回执损坏时不复用旧验证，保留目录供用户重新验证。
        }

        return items;
    }
}

export async function runHost(
    config: CliConfig, model: CliModel, prompt: string, signal: AbortSignal, limits: ModelActivity, output?: OutputSink
): Promise<CliResult> {

    const catalog = owners.get(config);

    if (!catalog) {
        throw new Problem(409, '宿主模型尚未绑定当前工作台，已阻止调用。');
    }

    using watch = new SilenceWatch(describeAgent(config, model), limits);

    return await catalog.run(config.id, { model, prompt, signal, output, activity: watch.activity.bind(watch) });
}
