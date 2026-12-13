import { Component, createRef, type FormEvent, type ReactElement, type SyntheticEvent } from 'react';
import { ChevronRight, SlidersHorizontal, SquareTerminal, X } from 'lucide-react';
import { loadSettings, saveSettings, errorText } from './api';
import type { Settings } from '../shared/contracts';
import { defaultTimeouts, type CliTimeouts } from '../shared/timeouts';

const timeoutLabels: Record<keyof CliTimeouts, string> = {
    verification: 'CLI 验证',
    plan: '制定方案',
    plan_review: '方案复审',
    code: '执行方案',
    code_review: '代码审核',
    idle: '连续无输出'
};

const stages = Object.keys(timeoutLabels) as Array<keyof CliTimeouts>;

function readTimeouts(fields: FormData): CliTimeouts {

    const timeouts = { ...defaultTimeouts };

    for (const stage of stages) {
        timeouts[stage] = Number(fields.get('timeout-' + stage));
    }

    return timeouts;
}

interface DialogProps {
    close: () => void;

    showCli: () => void;
}

export class SettingsDialog extends Component<DialogProps> {
    private readonly modal = createRef<HTMLDialogElement>();

    public state = {
        settings: { planReviewLimit: 3, codeReviewLimit: 3 } as Settings,
        error: '',
        bLoaded: false,
        bBusy: false
    };

    public componentDidMount(): void {

        const dialog = this.modal.current;

        if (dialog) {
            dialog.showModal();
        }

        void this.read();
    }

    private async read(): Promise<void> {

        try {
            const settings = await loadSettings();
            this.setState({ settings, bLoaded: true });
        } catch (error) {
            this.setState({ error: errorText(error) });
        }
    }

    private cancel(event: SyntheticEvent): void {

        event.preventDefault();

        if (!this.state.bBusy) {
            this.props.close();
        }
    }

    private async save(event: FormEvent<HTMLFormElement>): Promise<void> {

        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        this.setState({ bBusy: true });

        try {
            await saveSettings({
                planReviewLimit: Number(fields.get('plan')),
                codeReviewLimit: Number(fields.get('code')),
                timeouts: readTimeouts(fields)
            }, this.state.settings);

            this.props.close();
        } catch (error) {
            this.setState({ error: errorText(error), bBusy: false });
        }
    }

    private timeoutField(stage: keyof CliTimeouts): ReactElement {

        const { timeouts = defaultTimeouts } = this.state.settings;

        return <label key={stage} className="setting-row">{timeoutLabels[stage]}
            <input type="number" name={'timeout-' + stage} min={stage === 'idle' ? 0 : 1} max="1440"
                step="1" required defaultValue={timeouts[stage]} />
        </label>;
    }

    public render(): ReactElement {

        const { settings, error, bLoaded, bBusy } = this.state;

        return <dialog className="workflow-settings" ref={this.modal} aria-labelledby="setting-title" onCancel={this.cancel.bind(this)}>
            <div className="inline">
                <h2 id="setting-title"><SlidersHorizontal size={19} />工作流设置</h2>
                <button aria-label="关闭设置" className="icon" disabled={bBusy} onClick={this.props.close}><X size={19} /></button>
            </div>
            <p className="description">设置每轮任务的复审上限，范围为 1 至 20 次。达到上限仍有分歧时，交由你裁决。</p>
            <button className="settings cli-link" disabled={bBusy} onClick={this.props.showCli}>
                <SquareTerminal size={17} />CLI 管理<ChevronRight size={16} />
            </button>
            {error && <p className="error" role="alert">{error}</p>}
            {bLoaded && <form onSubmit={this.save.bind(this)}>
                <label className="setting-row">方案复审上限
                    <input type="number" name="plan" min="1" max="20" disabled={bBusy} required defaultValue={settings.planReviewLimit} />
                </label>
                <label className="setting-row">代码审核上限
                    <input type="number" name="code" min="1" max="20" disabled={bBusy} required defaultValue={settings.codeReviewLimit} />
                </label>
                <fieldset disabled={bBusy} aria-describedby="timeout-help">
                    <legend>每次 CLI 调用超时（分钟）</legend>
                    <p className="description" id="timeout-help">
                        各阶段可设 1 至 1440 分钟。连续无标准输出的时限设为 0 或不短于该阶段时限时，仅使用阶段时限。
                        超时设置在下次验证、启动或继续执行时生效，不影响运行中的任务。
                    </p>
                    <div className="timeout-fields">{stages.map(this.timeoutField.bind(this))}</div>
                </fieldset>
                <footer className="actions">
                    <button type="button" className="secondary" onClick={this.props.close} disabled={bBusy}>取消</button>
                    <button className="primary" disabled={bBusy}>保存设置</button>
                </footer>
            </form>}
        </dialog>;
    }
}
