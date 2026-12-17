import { Component, createRef, type FormEvent, type ReactElement, type SyntheticEvent } from 'react';
import { ChevronRight, SlidersHorizontal, SquareTerminal, X } from 'lucide-react';
import { loadSettings, saveSettings, errorText } from './api';
import { ReviewSettings } from '../shared/ReviewSettings';
import { idleReminderMinutes, reminderDuration, type Settings } from '../shared/contracts';

interface DialogProps {
    close: () => void;

    showCli: () => void;
}

const reviewLabels = { plan: '方案复审', result: '成果复审', code: '代码复审' };

export class SettingsDialog extends Component<DialogProps> {
    private readonly modal = createRef<HTMLDialogElement>();

    public state = {
        settings: { planReviewLimit: 3, codeReviewLimit: 3 } as Settings,
        original: { planReviewLimit: 3, codeReviewLimit: 3 } as Settings,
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
            this.setState({ settings, original: settings, bLoaded: true });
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

    private changeReviewSettings(settings: Settings): void {

        this.setState({ settings });
    }

    private async save(event: FormEvent<HTMLFormElement>): Promise<void> {

        event.preventDefault();
        this.setState({ bBusy: true });

        try {
            await saveSettings(this.state.settings, this.state.original);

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
            <p className="description">适用于新启动的任务。方案通过后，指定项目目录的任务走代码复审，其余走成果复审。</p>
            <button className="settings cli-link" disabled={bBusy} onClick={this.props.showCli}>
                <SquareTerminal size={17} />CLI 管理<ChevronRight size={16} />
            </button>
            {error && <p className="error" role="alert">{error}</p>}
            {bLoaded && <form onSubmit={this.save.bind(this)}>
                <ReviewSettings settings={settings} original={this.state.original} labels={reviewLabels}
                    continuous="持续模式" limitSuffix="上限" bDisabled={bBusy} onChange={this.changeReviewSettings.bind(this)} />
                <p className="description">限次为 1 至 20 轮。开启持续模式后，有修改意见就自动修订并复审，直至通过。
                    可随时中断，持续调用模型可能产生额外费用。</p>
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
