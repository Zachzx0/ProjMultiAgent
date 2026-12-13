import { Component, createRef, type ReactElement } from 'react';
import { ChevronDown, Cpu } from 'lucide-react';
import { chooseModel, describeAgent, sameExecution, type CliChoice, type CliConfig, type CliOverview } from '../shared/cli';
import { errorText, request } from './api';
import './picker.css';

interface PickerProps {
    choices: CliChoice[];

    bDisabled: boolean;

    change: (choices: CliChoice[]) => void;
}

function keyOf(choice: CliChoice): string {

    return JSON.stringify([choice.id, choice.revision, choice.provider, choice.model]);
}

function indexConfigs(overview: CliOverview): Map<string, CliConfig> {

    const configs = new Map<string, CliConfig>();

    for (const entry of overview.entries) {
        configs.set(entry.config.id, entry.config);
    }

    return configs;
}

function reconcileChoices(choices: CliChoice[], previous: CliOverview, current: CliOverview): CliChoice[] {

    const earlier = indexConfigs(previous);
    const latest = indexConfigs(current);
    const retained: CliChoice[] = [];

    for (const choice of choices) {
        const config = latest.get(choice.id);
        let selection = choice;

        if (config) {
            const old = earlier.get(choice.id);

            if (old) {
                if (old.revision === choice.revision) {
                    if (sameExecution(old, config)) {
                        selection = chooseModel(config, choice);
                    }
                }
            }
        }

        retained.push(selection);
    }

    return retained;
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
            selected.set(keyOf(current), current);
        }

        const key = keyOf(choice);

        if (selected.has(key)) {
            selected.delete(key);
        } else {
            selected.set(key, choice);
        }

        this.props.change(Array.from(selected.values()));
    }

    private options(missing: Set<string>): ReactElement[] {

        const items: ReactElement[] = [];

        for (const { config, verifications } of this.state.overview.entries) {
            for (const model of config.models) {
                const choice = chooseModel(config, model);
                const key = keyOf(choice);
                const bSelected = missing.delete(key);
                let status = '待验证';

                for (const result of verifications) {
                    if (keyOf(chooseModel(config, result)) === key) {
                        status = result.bPassed ? '已验证' : '需复测';
                    }
                }

                items.push(<label key={key}>
                    <input type="checkbox" checked={bSelected} disabled={this.props.bDisabled}
                        onChange={this.toggle.bind(this, choice)} />
                    <span>{describeAgent(config, model)}</span>
                    <small>{status}</small>
                </label>);
            }
        }

        for (const choice of this.props.choices) {
            const key = keyOf(choice);

            if (missing.has(key)) {
                items.push(<label key={key}>
                    <input type="checkbox" checked disabled={this.props.bDisabled}
                        onChange={this.toggle.bind(this, choice)} />
                    <span>{choice.provider} / {choice.model} · 原配置 v{choice.revision}</span>
                    <small>取消勾选可移除</small>
                </label>);
            }
        }

        return items;
    }

    public render(): ReactElement {

        const missing = new Set(this.props.choices.map(keyOf));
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
            hint = '自动保存不会调用模型。保存草稿或继续验证仅按需发送验证样例，可能消耗额度。执行时，首选模型主办，其余按勾选顺序复审。';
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
