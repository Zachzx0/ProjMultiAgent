import { Component, createRef, type FormEvent, type ReactElement, type SyntheticEvent } from 'react';
import { ChevronRight, SlidersHorizontal, SquareTerminal, X } from 'lucide-react';
import { loadSettings, saveSettings, errorText } from './api';
import { idleReminderMinutes, reminderDuration, type Settings } from '../shared/contracts';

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
                ...this.state.settings,
                planReviewLimit: Number(fields.get('plan')),
                codeReviewLimit: Number(fields.get('code'))
            }, this.state.settings);

            this.props.close();
        } catch (error) {
            this.setState({ error: errorText(error), bBusy: false });
        }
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
                <section className="reminder-policy">
                    <strong>模型无有效输出提醒</strong>
                    <p className="description">
                        连续无有效输出满 {idleReminderMinutes.map(reminderDuration).join('、')}时各提醒一次。收到非空白标准输出后重新计时。
                        模型调用不会因运行时间过长或无有效输出而自动中断，你可以手动中断任务。
                    </p>
                </section>
                <footer className="actions">
                    <button type="button" className="secondary" onClick={this.props.close} disabled={bBusy}>取消</button>
                    <button className="primary" disabled={bBusy}>保存设置</button>
                </footer>
            </form>}
        </dialog>;
    }
}
