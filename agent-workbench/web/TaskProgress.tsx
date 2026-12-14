import { Component, createRef, type ReactElement } from 'react';
import { CircleAlert, LoaderCircle, RotateCw, Square, TriangleAlert } from 'lucide-react';
import { describeAgent, type CliChoice } from '../shared/cli';
import type { TaskSnapshot, TaskSummary } from '../shared/contracts';
import { errorText, interruptTask, request } from './api';
import { ModelPicker } from './ModelPicker';
import { StreamPreview } from './StreamPreview';
import './progress.css';

export function statusLabel(task: TaskSummary): string {

    let label = '已保存';

    if (task.status === 'running') {
        label = '执行中';
    } else if (task.status === 'execution_failed') {
        label = '执行失败';
    } else if (task.status === 'execution_interrupted') {
        label = '执行已中断';
    } else if (task.status === 'awaiting_review') {
        label = '待人工复审';
    } else if (task.status === 'completed') {
        label = '已完成';
    } else if (task.status === 'draft') {
        label = '填写中';
    } else if (task.status === 'preparing') {
        label = '准备中';
    } else if (task.status === 'failed') {
        label = '验证失败';
    } else if (task.status === 'interrupted') {
        label = '验证已中断';
    }

    return label;
}

function preparationMessage(task: TaskSnapshot, message: string): ReactElement {

    let content = <p>{message}</p>;

    if (task.status === 'preparing') {
        content = <p>需求已保存。关闭网页后，后台会继续验证。</p>;
    } else if (task.status === 'failed') {
        const failures: ReactElement[] = [];
        let bShowMessage = Boolean(message);

        for (const { config, verification } of task.bindings ?? []) {
            if (verification.bPassed) {
                continue;
            }

            const label = describeAgent(config, verification);

            // 旧任务的汇总也可能只保存了首条模型错误，其他全局错误需单独保留。
            if (message === `${label} 验证失败。${verification.message}`) {
                bShowMessage = false;
            }

            failures.push(<li key={failures.length}>
                <strong>{label}</strong> {verification.message}
            </li>);
        }

        if (failures.length > 1) {
            content = <>
                {bShowMessage && <p>{message}</p>}
                <ul className="verification-failures" aria-label="模型验证失败原因">{failures}</ul>
            </>;
        }
    }

    return content;
}

export interface ProgressProps {
    task: TaskSnapshot;

    onBusy: (bBusy: boolean) => void;

    onSaved: (task: TaskSnapshot) => void;

    bDisabled: boolean;
}

export class StopTask extends Component<ProgressProps> {
    private readonly confirmation = createRef<HTMLDialogElement>();

    public state = { bBusy: false, error: '' };

    private ask(): void {

        const confirmation = this.confirmation.current;

        if (confirmation) {
            confirmation.showModal();
        }
    }

    private dismiss(): void {

        const confirmation = this.confirmation.current;

        if (confirmation) {
            confirmation.close();
        }
    }

    private async interrupt(): Promise<void> {

        const confirmation = this.confirmation.current;

        if (confirmation && confirmation.open) {
            this.dismiss();
            this.props.onBusy(true);
            this.setState({ bBusy: true, error: '' });

            try {
                const next = await interruptTask(this.props.task);
                this.props.onSaved(next);
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                this.props.onBusy(false);
                this.setState({ bBusy: false });
            }
        }
    }

    public render(): ReactElement {

        const { bBusy, error } = this.state;
        const activity = this.props.task.status === 'running' ? '执行' : '模型验证';

        return <>
            <button type="button" className="stop" disabled={bBusy || this.props.bDisabled} onClick={this.ask.bind(this)}>
                <Square size={13} fill="currentColor" />{bBusy ? '正在中断…' : '中断任务'}
            </button>
            {error && <p className="error" role="alert">{error}</p>}
            <dialog ref={this.confirmation} className="confirm-stop" aria-labelledby="stop-title" aria-describedby="stop-info">
                <h2 id="stop-title"><TriangleAlert size={19} />确认中断任务？</h2>
                <p id="stop-info">将停止「{this.props.task.title}」的{activity}。需求、会话和已完成的结果都会保留，可以稍后继续。</p>
                <footer className="actions">
                    <button className="secondary" type="button" onClick={this.dismiss.bind(this)}>取消</button>
                    <button className="danger" type="button" onClick={this.interrupt.bind(this)}>确认中断</button>
                </footer>
            </dialog>
        </>;
    }
}

export class TaskProgress extends Component<ProgressProps> {
    public state = { bBusy: false, bSelecting: false, error: '', choices: [] as CliChoice[] };

    private change(choices: CliChoice[]): void {

        this.setState({ choices });
    }

    private select(): void {

        const choices = this.props.task.choices ?? [];
        this.setState({ bSelecting: !this.state.bSelecting, choices, error: '' });
    }

    private async retry(): Promise<void> {

        const { task } = this.props;
        const data: { expectedSequence: number; choices?: CliChoice[] } = { expectedSequence: task.sequence };

        if (this.state.bSelecting) {
            data.choices = this.state.choices;
        }

        this.props.onBusy(true);
        this.setState({ bBusy: true, error: '' });

        try {
            const next = await request<TaskSnapshot>('/api/tasks/' + task.id + '/retry', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });

            this.props.onSaved(next);
        } catch (error) {
            this.setState({ error: errorText(error) });
        } finally {
            this.props.onBusy(false);
            this.setState({ bBusy: false });
        }
    }

    public render(): ReactElement {

        const { task } = this.props;
        const { bSelecting, choices, bBusy, error } = this.state;
        const bRunning = task.status === 'preparing';
        const { completed, total, message } = task.preparation ?? { completed: 0, total: 0, message: '' };
        const current = (task.choices ?? [])[completed];
        const bDisabled = bBusy || this.props.bDisabled;
        let bRetryDisabled = bDisabled;

        if (bSelecting) {
            if (choices.length === 0) {
                bRetryDisabled = true;
            }
        }

        return <section className={bRunning ? 'preparation' : 'preparation paused'}>
            <div role="status">
                <h2>{bRunning ? <LoaderCircle className="cli-spin" size={16} /> : <CircleAlert size={16} />}
                    {bRunning ? '正在验证模型' : statusLabel(task)}
                    <small>已检查 {completed} / {total}</small>
                </h2>
                {bRunning && current && <p>{current.provider} / {current.model}</p>}
                {bRunning && <progress max={total} value={completed} aria-label="模型验证进度" />}
                {preparationMessage(task, message)}
            </div>
            {bRunning && <StopTask {...this.props} />}
            {bRunning && <StreamPreview task={task} />}
            {!bRunning && <div>
                <p>需求已保留。继续时将复用仍然有效的验证结果，其余调用可能消耗模型额度。验证通过后可手动开始执行。</p>
                {bSelecting && <ModelPicker choices={choices} bDisabled={bDisabled} change={this.change.bind(this)} />}
                {error && <p className="error" role="alert">{error}</p>}
                <div className="retry-actions">
                    <button className="secondary" type="button" onClick={this.select.bind(this)} disabled={bDisabled}>
                        {bSelecting ? '取消调整' : '调整模型'}
                    </button>
                    <button className="primary" type="button" onClick={this.retry.bind(this)} disabled={bRetryDisabled}>
                        <RotateCw size={16} />继续验证
                    </button>
                </div>
            </div>}
        </section>;
    }
}
