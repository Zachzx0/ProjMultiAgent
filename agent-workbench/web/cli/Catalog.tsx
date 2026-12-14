import { Component, type ReactElement } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronUp, MonitorCheck, Pencil, Plus, ScanSearch, SquareTerminal, Trash2 } from 'lucide-react';
import type { CliChoice, CliConfig, CliEntry, CliModel, Verification } from '../../shared/cli';
import { errorText, formatTime } from '../api';
import { blankConfig, choiceKey, modelLabel, modelOptions, post, type Run } from './operations';

interface CatalogProps {
    entries: CliEntry[];

    run: Run;

    scan: () => void;

    edit: (draft: CliConfig) => void;

    remove: (config: CliConfig) => void;

    updated: (entry: CliEntry) => void;

    handoff: () => void;

    status: (label: string) => void;

    report: (text: string) => void;
}

function verification(entry: CliEntry, model: CliModel): Verification {

    let result = { ...model, bPassed: false, actualModel: '', checkedAt: '', message: '', bSession: false };

    for (const record of entry.verifications) {
        if (record.provider === model.provider) {
            if (record.model === model.model) {
                result = record;
                break;
            }
        }
    }

    return result;
}

function needsAntigravityModels(entry: CliEntry): boolean {

    const { config, check } = entry;
    let bMissing = false;

    if (config.template === 'antigravity') {
        if (config.runArgs.includes('{model}')) {
            if (    check.bReady
                ||  check.bNeedsConfiguration) {
                bMissing = config.models.length === 0;
            }
        }
    }

    return bMissing;
}

function localStatus(entry: CliEntry, bAutomaticDsh: boolean): ReactElement {

    const { check } = entry;
    let status = <small className="cli-tag">本机待检查</small>;

    if (needsAntigravityModels(entry)) {
        status = <small className="cli-tag">待获取模型</small>;
    } else if (check.bNeedsConfiguration) {
        const label = bAutomaticDsh ? '已识别，待补充信息' : '已识别，参数待配置';
        status = <small className="cli-tag">{label}</small>;
    } else if (check.checkedAt) {
        const text = check.bReady ? '本机就绪' : '检查失败';
        const tone = check.bReady ? 'cli-tag ok' : 'cli-tag failed';
        status = <small className={tone}>{text}</small>;
    }

    return status;
}

function prioritizedModels(entry: CliEntry): CliModel[] {

    const passed: CliModel[] = [];
    const remaining: CliModel[] = [];

    for (const model of entry.config.models) {
        if (verification(entry, model).bPassed) {
            passed.push(model);
        } else {
            remaining.push(model);
        }
    }

    return passed.concat(remaining);
}

function toggled(items: Set<string>, key: string): Set<string> {

    const next = new Set(items);

    if (next.has(key)) {
        next.delete(key);
    } else {
        next.add(key);
    }

    return next;
}

function resultLabel(record: Verification, error: string): ReactElement {

    let result = <small className="cli-tag">未验证</small>;

    if (error) {
        result = <small className="cli-failure">验证未完成 · {error}</small>;
    } else if (record.checkedAt) {
        const tone = record.bPassed ? 'cli-tag ok' : 'cli-tag failed';
        const text = record.bPassed ? '验证通过' : '验证失败';

        result = <details>
            <summary><small className={tone}>{text}</small> <time>{formatTime(record.checkedAt)}</time></summary>
            <small>{record.message}</small>
            {record.actualModel && <small>返回模型 · {record.actualModel}</small>}
            {record.bSession && <small>已返回会话标识</small>}
        </details>;
    }

    return result;
}

export class Catalog extends Component<CatalogProps> {
    public state = {
        selected: new Set<string>(),
        expanded: new Set<string>(),
        errors: new Map<string, string>()
    };

    public componentDidUpdate(previous: CatalogProps): void {

        if (previous.entries !== this.props.entries) {
            const expanded = new Set(this.state.expanded);

            for (const entry of this.props.entries) {
                if (entry.catalogBaseRevision === undefined) {
                    continue;
                }

                for (const old of previous.entries) {
                    if (old.config.id === entry.config.id) {
                        if (old.config.models.length < entry.config.models.length) {
                            expanded.add(entry.config.id);
                        }

                        break;
                    }
                }
            }

            if (expanded.size !== this.state.expanded.size) {
                this.setState({ expanded });
            }
        }
    }

    private toggle(key: string): void {

        this.setState({ selected: toggled(this.state.selected, key) });
    }

    private toggleModels(id: string): void {

        this.setState({ expanded: toggled(this.state.expanded, id) });
    }

    private async check(config: CliConfig, signal: AbortSignal): Promise<void> {

        const { id, revision } = config;
        const entry = await post<CliEntry>('check', { id, revision }, signal);
        this.props.updated(entry);
        this.props.report(config.name + ' · ' + entry.check.message);
    }

    private probe(config: CliConfig): void {

        this.props.run('正在检查 ' + config.name + ' 的版本和帮助…', this.check.bind(this, config));
    }

    private async verify(keys: string[], signal: AbortSignal): Promise<void> {

        let passed = 0;
        let index = 0;
        const labels = modelOptions(this.props.entries);
        const errors = new Map(this.state.errors);

        for (const key of keys) {
            signal.throwIfAborted();
            const choice: CliChoice = JSON.parse(key);
            index++;
            const label = labels.get(key) ?? modelLabel(choice);
            this.props.status('正在验证 ' + index + ' / ' + keys.length + ' · ' + label);

            try {
                const entry = await post<CliEntry>('verify', { choice }, signal);
                this.props.updated(entry);
                errors.delete(key);

                if (verification(entry, choice).bPassed) {
                    passed++;
                }
            } catch (error) {
                signal.throwIfAborted();
                errors.set(key, errorText(error));
            }

            this.setState({ errors: new Map(errors) });
        }

        this.props.report('验证完成 · 通过 ' + passed + ' 项，未通过 ' + (keys.length - passed) + ' 项。');
    }

    private start(keys: string[]): void {

        this.props.run('正在验证模型…', this.verify.bind(this, keys));
    }

    private availableSelection(): string[] {

        const keys: string[] = [];

        for (const { config } of this.props.entries) {
            for (const item of config.models) {
                const key = choiceKey(config, item);

                if (this.state.selected.has(key)) {
                    keys.push(key);
                }
            }
        }

        return keys;
    }

    private modelRow(entry: CliEntry, item: CliModel): ReactElement {

        const key = choiceKey(entry.config, item);
        const record = verification(entry, item);
        const error = this.state.errors.get(key) ?? '';

        return <li className="cli-model" key={key}>
            <label>
                <input type="checkbox" checked={this.state.selected.has(key)} onChange={this.toggle.bind(this, key)} />
                {item.agentName ? <span className="cli-agent-label">
                    <strong>{item.agentName}</strong><small>{modelLabel(item)}</small>
                </span> : modelLabel(item)}
            </label>
            {resultLabel(record, error)}
            <button className="cli-action" title="真实调用此模型，会消耗额度" onClick={this.start.bind(this, [key])}>验证</button>
        </li>;
    }

    private modelList(entry: CliEntry): ReactElement {

        const { config } = entry;
        const bExpanded = this.state.expanded.has(config.id);
        let visible = config.models;
        let hidden = 0;

        if (config.models.length > 3) {
            const all = prioritizedModels(entry);
            const preview = all.slice(0, 2);

            for (const item of all.slice(2)) {
                if (this.state.selected.has(choiceKey(config, item))) {
                    preview.push(item);
                }
            }

            hidden = all.length - preview.length;
            visible = bExpanded ? all : preview;
        }

        return <>
            <ul>{visible.map(this.modelRow.bind(this, entry))}</ul>
            {hidden > 0 && <button className="cli-action" aria-expanded={bExpanded}
                onClick={this.toggleModels.bind(this, config.id)}>
                {bExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                {bExpanded ? '收起模型' : '展开其余 ' + hidden + ' 个模型'}
            </button>}
        </>;
    }

    private item(entry: CliEntry): ReactElement {

        const { config, check } = entry;
        const bAutomaticDsh = config.template === 'dsh' && config.format === 'dsh';
        const automaticTip = '尚未读取到默认模型。请查看上方检查结果，处理后重新扫描本机。';
        const manualTip = '尚未绑定模型，请编辑配置添加服务商和模型。';
        let unboundTip = bAutomaticDsh ? automaticTip : manualTip;

        if (needsAntigravityModels(entry)) {
            unboundTip = '点击「本机检查」获取可用模型，再点「编辑」设置 Agent 名称。';
        }

        return <article className="cli-tool" key={config.id} aria-label={config.name}>
            <div className="cli-line">
                <h3>{config.name}</h3>
                {localStatus(entry, bAutomaticDsh)}
                <small>共 {config.models.length} 个模型</small>
                <div className="cli-buttons">
                    <button onClick={this.probe.bind(this, config)}><MonitorCheck size={15} />本机检查</button>
                    <button onClick={this.props.edit.bind(null, config)}><Pencil size={14} />编辑</button>
                    <button className="cli-delete" aria-label="删除" title="删除"
                        onClick={this.props.remove.bind(null, config)}><Trash2 size={15} /></button>
                </div>
            </div>
            <p className="cli-path">{config.executable}</p>
            <small>{check.version} {check.message} {check.checkedAt && <time>{formatTime(check.checkedAt)}</time>}</small>
            {config.models.length === 0 && <p className="cli-unbound">{unboundTip}</p>}
            {this.modelList(entry)}
        </article>;
    }

    public render(): ReactElement {

        const { entries, scan, handoff, edit } = this.props;
        const keys = this.availableSelection();

        return <>
            <div className="cli-line">
                <h3>本机配置 <span>{entries.length}</span></h3>
                <div className="cli-buttons">
                    <button className="secondary" onClick={handoff}><ArrowRightLeft size={16} />交接验收</button>
                    <button className="secondary" onClick={scan}><ScanSearch size={16} />扫描本机</button>
                    <button className="primary" onClick={edit.bind(null, blankConfig())}><Plus size={16} />新增 CLI</button>
                </div>
            </div>
            <p className="cli-tip">扫描和本机检查会读取 CLI 信息及 DeepSeek Harness 默认模型。Antigravity 可能联网查询可用模型，不会发送任务内容。</p>
            {entries.length === 0 && <div className="cli-empty">
                <SquareTerminal size={36} />
                <h3>尚未发现 CLI</h3>
                <p>安装后扫描本机，或通过名称和路径新增配置。</p>
            </div>}
            {entries.length > 0 && <div className="cli-batch">
                <p>验证会真实调用模型，消耗额度。批量验证仅运行勾选的组合。</p>
                <button className="secondary" disabled={!keys.length} onClick={this.start.bind(this, keys)}>
                    验证所选 ({keys.length})
                </button>
            </div>}
            {entries.map(this.item.bind(this))}
        </>;
    }
}
