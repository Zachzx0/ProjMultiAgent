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

function retainChoices(choices: CliChoice[], previous: CliOverview, current: CliOverview): CliChoice[] {

    const earlier = indexConfigs(previous);
    const latest = indexConfigs(current);
    const retained: CliChoice[] = [];

    for (const choice of choices) {
        const config = latest.get(choice.id);

        if (!config) {
            continue;
        }

        if (config.revision === choice.revision) {
            retained.push(choice);
        } else {
            const old = earlier.get(choice.id);

            if (old) {
                if (sameExecution(old, config)) {
                    retained.push(chooseModel(config, choice));
                }
            }
        }
    }

    return retained;
}

export class ModelPicker extends Component<PickerProps> {
    public state = { overview: { templates: [], entries: [] } as CliOverview, error: '', bLoading: true };

    private readonly panel = createRef<HTMLDetailsElement>();

    private readonly refreshPanel = this.refresh.bind(this);

    public componentDidMount(): void {

        window.addEventListener('cli-change', this.refreshPanel);
    }

    public componentWillUnmount(): void {

        window.removeEventListener('cli-change', this.refreshPanel);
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
            this.setState({ bLoading: true, error: '' });

            try {
                const overview = await request<CliOverview>('/api/cli', { cache: 'no-store' });
                const retained = retainChoices(this.props.choices, this.state.overview, overview);

                if (retained.length !== this.props.choices.length) {
                    this.setState({ error: '有配置已更新，请重新选择对应模型。' });
                }

                if (this.props.choices.length > 0) {
                    this.props.change(retained);
                }

                this.setState({ overview });
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                this.setState({ bLoading: false });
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

    private options(): ReactElement[] {

        const items: ReactElement[] = [];
        const selected = new Set(this.props.choices.map(keyOf));

        for (const { config, verifications } of this.state.overview.entries) {
            for (const model of config.models) {
                const choice = chooseModel(config, model);
                const key = keyOf(choice);
                let status = '待验证';

                for (const result of verifications) {
                    if (keyOf(chooseModel(config, result)) === key) {
                        status = result.bPassed ? '已验证' : '需复测';
                    }
                }

                items.push(<label key={key}>
                    <input type="checkbox" checked={selected.has(key)} disabled={this.props.bDisabled}
                        onChange={this.toggle.bind(this, choice)} />
                    <span>{describeAgent(config, model)}</span>
                    <small>{status}</small>
                </label>);
            }
        }

        return items;
    }

    public render(): ReactElement {

        const items = this.options();
        const { bLoading, error } = this.state;
        const count = this.props.choices.length;
        let hint = '尚无可选模型，请从侧栏的 CLI 管理添加。';

        if (bLoading) {
            hint = '正在读取本地配置…';
        } else if (items.length > 0) {
            hint = '保存时只对所选的未通过组合发起真实调用，可能消耗额度。仅使用临时样例，不发送任务正文。';
        }

        return <details className="picker" ref={this.panel} onToggle={this.refreshPanel}>
            <summary><Cpu size={16} />关联 CLI 模型
                <span>{count ? '已选 ' + count + ' 项 · 保存时按需验证' : '可选'}</span>
                <ChevronDown size={16} />
            </summary>
            <p>{hint}</p>
            {error && <p role="alert">{error}</p>}
            <div>{items}</div>
        </details>;
    }
}
