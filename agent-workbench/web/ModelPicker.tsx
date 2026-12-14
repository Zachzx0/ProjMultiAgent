import { Component, createRef, Fragment, type ChangeEvent, type ReactElement } from 'react';
import { ChevronDown, Cpu } from 'lucide-react';
import {
    choiceKey, chooseModel, cliCapabilities, describeAgent, effortLabel, sameExecution, taskChoice,
    type CliCapabilities, type CliChoice, type CliEntry, type CliOverview
} from '../shared/cli';
import { errorText, request } from './api';
import './picker.css';

interface PickerProps {
    choices: CliChoice[];

    bDisabled: boolean;

    change: (choices: CliChoice[]) => void;
}

function indexEntries(overview: CliOverview): Map<string, CliEntry> {

    const entries = new Map<string, CliEntry>();

    for (const entry of overview.entries) {
        entries.set(entry.config.id, entry);
    }

    return entries;
}

function retainedByScan(entry: CliEntry, choice: CliChoice): boolean {

    const { config, catalogBaseRevision } = entry;
    let bRetained = false;

    if (catalogBaseRevision !== undefined) {
        if (    choice.revision >= catalogBaseRevision
            &&  choice.revision < config.revision) {
            for (const model of config.models) {
                if (    model.provider === choice.provider
                    &&  model.model === choice.model) {
                    bRetained = true;
                    break;
                }
            }
        }
    }

    return bRetained;
}

function reconcileChoices(choices: CliChoice[], previous: CliOverview, current: CliOverview): CliChoice[] {

    const earlier = indexEntries(previous);
    const latest = indexEntries(current);
    const retained: CliChoice[] = [];

    for (const choice of choices) {
        const entry = latest.get(choice.id);
        let selection = choice;

        if (entry) {
            const { config } = entry;
            const old = earlier.get(choice.id);

            if (retainedByScan(entry, choice)) {
                selection = taskChoice({ ...choice, revision: config.revision });
            } else if (old) {
                if (old.config.revision === choice.revision) {
                    if (sameExecution(old.config, config)) {
                        selection = taskChoice({ ...choice, revision: config.revision });
                    }
                }
            }
        }

        retained.push(selection);
    }

    return retained;
}

function effortOption(value: string): ReactElement {

    return <option key={value} value={value}>{effortLabel(value)}</option>;
}

export class ModelPicker extends Component<PickerProps> {
    public state = { overview: { templates: [], entries: [] } as CliOverview, error: '', bLoading: true };

    private readonly panel = createRef<HTMLDetailsElement>();

    private readonly refreshPanel = this.refresh.bind(this);

    private requestId = 0;

    public componentDidMount(): void {

        window.addEventListener('cli-change', this.refreshPanel);
        void this.refresh();
    }

    public componentDidUpdate(previous: PickerProps): void {

        if (previous.choices.length === 0) {
            if (this.props.choices.length > 0) {
                if (this.state.bLoading) {
                    void this.refresh();
                }
            }
        }
    }

    public componentWillUnmount(): void {

        window.removeEventListener('cli-change', this.refreshPanel);
        this.requestId++;
    }

    private async refresh(): Promise<void> {

        const panel = this.panel.current;
        let bNeeded = this.props.choices.length > 0;

        if (panel) {
            if (panel.open) {
                bNeeded = true;
            }
        }

        if (bNeeded) {
            const requestId = ++this.requestId;
            this.setState({ bLoading: true, error: '' });

            try {
                const overview = await request<CliOverview>('/api/cli', { cache: 'no-store' });

                if (requestId === this.requestId) {
                    const retained = reconcileChoices(this.props.choices, this.state.overview, overview);

                    if (!this.props.bDisabled) {
                        if (JSON.stringify(retained) !== JSON.stringify(this.props.choices)) {
                            this.props.change(retained);
                        }
                    }

                    this.setState({ overview, bLoading: false });
                }
            } catch (error) {

                if (requestId === this.requestId) {
                    this.setState({ error: errorText(error), bLoading: false });
                }
            }
        }
    }

    private toggle(choice: CliChoice): void {

        const selected = new Map<string, CliChoice>();

        for (const current of this.props.choices) {
            selected.set(choiceKey(current), current);
        }

        const key = choiceKey(choice);

        if (selected.has(key)) {
            selected.delete(key);
        } else {
            selected.set(key, choice);
        }

        this.props.change(Array.from(selected.values()));
    }

    private changeOption(choice: CliChoice, event: ChangeEvent<HTMLSelectElement>): void {

        const { name, value } = event.currentTarget;
        const choices = this.props.choices.slice();
        const index = choices.indexOf(choice);
        const updated = { ...choice };

        if (name === 'fast') {
            if (value === '') {
                delete updated.bFast;
            } else {
                updated.bFast = value === 'true';
            }
        } else if (value === '') {
            delete updated.effort;
        } else {
            updated.effort = value;
        }

        if (index >= 0) {
            choices[index] = taskChoice(updated);
            this.props.change(choices);
        }
    }

    private settings(choice: CliChoice, label: string, capabilities: CliCapabilities): ReactElement {

        const { bFast, efforts } = capabilities;
        const fast = String(choice.bFast ?? '');
        const effort = choice.effort ?? '';
        const bEffort = efforts.length > 0;
        let bFastUnavailable = !bFast;
        let bEffortUnavailable = !bEffort;
        let bStaleFast = false;
        let bStaleEffort = false;

        if (fast) {
            bFastUnavailable = false;
            bStaleFast = !bFast;
        }

        if (effort) {
            bEffortUnavailable = false;
            bStaleEffort = !efforts.includes(effort);
        }

        const change = this.changeOption.bind(this, choice);
        const fastLabel = choice.bFast ? '开启' : '关闭';
        const bFastDisabled = this.props.bDisabled ? true : bFastUnavailable;
        const bEffortDisabled = this.props.bDisabled ? true : bEffortUnavailable;

        return <div className="member-options" role="group" aria-label={label}>
            <label>Fast 模式
                <select name="fast" value={fast} disabled={bFastDisabled} onChange={change}>
                    <option value="">{bFastUnavailable ? '不支持' : '跟随 CLI'}</option>
                    {bFast && <option value="true">开启</option>}
                    {bFast && <option value="false">关闭</option>}
                    {bStaleFast && <option value={fast} disabled>{fastLabel}（已失效）</option>}
                </select>
            </label>
            <label>能力等级
                <select name="effort" value={effort} disabled={bEffortDisabled} onChange={change}>
                    <option value="">{bEffortUnavailable ? '不支持' : '跟随 CLI'}</option>
                    {efforts.map(effortOption)}
                    {bStaleEffort && <option value={effort} disabled>{effortLabel(effort)}（已失效）</option>}
                </select>
            </label>
            {choice.bFast && <small>开启 Fast 可能产生更高费用。</small>}
        </div>;
    }

    private options(missing: Map<string, CliChoice>): ReactElement[] {

        const items: ReactElement[] = [];

        for (const { config, verifications } of this.state.overview.entries) {
            for (const model of config.models) {
                const choice = chooseModel(config, model);
                const key = choiceKey(choice);
                const selected = missing.get(key);
                const label = describeAgent(config, model);
                let settings = <></>;
                let status = '待验证';

                if (selected) {
                    missing.delete(key);

                    if (this.state.overview.bSupportsTaskOptions) {
                        const capabilities = cliCapabilities(config, model, this.state.overview.templates);
                        settings = this.settings(selected, label, capabilities);
                    }
                }

                for (const result of verifications) {
                    if (choiceKey(chooseModel(config, result)) === key) {
                        status = result.bPassed ? '已验证' : '需复测';
                    }
                }

                items.push(<Fragment key={key}>
                    <label>
                        <input type="checkbox" checked={Boolean(selected)} disabled={this.props.bDisabled}
                            onChange={this.toggle.bind(this, choice)} />
                        <span>{label}</span>
                        <small>{status}</small>
                    </label>
                    {settings}
                </Fragment>);
            }
        }

        for (const [key, choice] of missing) {
            const label = choice.provider + ' / ' + choice.model + ' · 原配置 v' + choice.revision;

            items.push(<Fragment key={key}>
                <label>
                    <input type="checkbox" checked disabled={this.props.bDisabled}
                        onChange={this.toggle.bind(this, choice)} />
                    <span>{label}</span>
                    <small>取消勾选可移除</small>
                </label>
                {this.state.overview.bSupportsTaskOptions && this.settings(choice, label, { bFast: false, efforts: [] })}
            </Fragment>);
        }

        return items;
    }

    public render(): ReactElement {

        const missing = new Map<string, CliChoice>();

        for (const choice of this.props.choices) {
            missing.set(choiceKey(choice), choice);
        }

        const items = this.options(missing);
        const { bLoading, error } = this.state;
        const count = this.props.choices.length;
        let hint = '尚无可选模型，请从侧栏的 CLI 管理添加。';
        let summary = count ? '已选 ' + count + ' 项 · 手动提交时按需验证' : '可选';
        let warning = error;

        if (bLoading) {
            hint = '正在读取本地配置…';
        } else if (error) {
            hint = '请关闭后重新展开模型列表以重试。';
            summary = '配置读取失败，请展开查看';
        } else if (missing.size > 0) {
            hint = '自动保存会保留尚未确认的选择。';
            summary = missing.size + ' 项配置已变更，请重新选择';
            warning = '请取消勾选原配置，再选择可用模型。';
        } else if (items.length > 0) {
            hint = '首位成员主办，其余成员复审。勾选后可单独设置 Fast 模式和能力等级。自动保存不会调用模型，提交时按需验证，可能消耗额度。';

            if (!this.state.overview.bSupportsTaskOptions) {
                hint = '当前后台仅支持选择模型。要设置 Fast 模式和能力等级，请在任务结束后从托盘停止服务，再重新打开工作台。';
            }
        }

        return <details className="picker" ref={this.panel} onToggle={this.refreshPanel}>
            <summary><Cpu size={16} />关联 CLI 模型
                <span>{summary}</span>
                <ChevronDown size={16} />
            </summary>
            <p>{hint}</p>
            {warning && <p role="alert">{warning}</p>}
            <div>{items}</div>
        </details>;
    }
}
