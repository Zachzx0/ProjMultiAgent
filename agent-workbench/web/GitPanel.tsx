import { Component, type ChangeEvent, type ReactElement } from 'react';
import type { Execution, TaskSnapshot } from '../shared/contracts';
import { errorText, gitAction } from './api';
import type { ProgressProps } from './TaskProgress';

interface GitProps extends ProgressProps {
    execution: Execution;
}

export class GitPanel extends Component<GitProps> {
    public state = { message: this.props.task.title.slice(0, 200), diff: '', error: '' };

    private change(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ message: event.currentTarget.value });
    }

    private async run(action: string): Promise<void> {

        const { task, execution, onBusy, onSaved } = this.props;
        const { directory, commitId } = execution;
        const message = this.state.message.trim();
        let bProceed = true;

        if (action === 'commit') {
            bProceed = window.confirm('确认将本次改动提交到本地仓库？\n' + directory + '\n' + message);
        } else if (action === 'revert') {
            bProceed = window.confirm('确认在以下项目创建回滚提交？\n' + directory + '\n' + commitId);
        }

        if (bProceed) {
            onBusy(true);
            this.setState({ error: '', diff: '' });

            try {
                if (action === 'diff') {
                    const { diff } = await gitAction<{ diff: string }>(task, action, '');
                    this.setState({ diff: diff || '没有差异' });
                } else {
                    const next = await gitAction<TaskSnapshot>(task, action, message);
                    onSaved(next);
                }
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                onBusy(false);
            }
        }
    }

    private pending(): ReactElement {

        const { bDisabled } = this.props;
        const { message, diff } = this.state;
        let bBlocked = bDisabled;

        if (!bBlocked) {
            bBlocked = !message.trim();
        }

        return <>
            <p>Git · 待提交</p>
            <input aria-label="提交说明" placeholder="提交说明" value={message} maxLength={200}
                disabled={bDisabled} onChange={this.change.bind(this)} />
            <button className="secondary" disabled={bDisabled} onClick={this.run.bind(this, 'diff')}>预览 Git 差异</button>
            <button className="primary" disabled={bBlocked} onClick={this.run.bind(this, 'commit')}>本地提交</button>
            {diff && <pre className="git-diff">{diff}</pre>}
        </>;
    }

    public render(): ReactElement {

        const { execution, bDisabled } = this.props;
        const { gitBase, commitId, revertId } = execution;
        let panel = <></>;

        if (gitBase) {
            let controls: ReactElement;

            if (commitId) {
                controls = <>
                    <p>Git · 已提交 {commitId}</p>
                    {revertId && <p>已回滚 {revertId}</p>}
                    {!revertId && <button className="secondary" disabled={bDisabled}
                        onClick={this.run.bind(this, 'revert')}>回滚提交</button>}
                </>;
            } else {
                controls = this.pending();
            }

            panel = <section className="decision git-panel" aria-label="本地 Git">
                {controls}
                {this.state.error && <div role="alert" className="error">{this.state.error}</div>}
            </section>;
        }

        return panel;
    }
}
