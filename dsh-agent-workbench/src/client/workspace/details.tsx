import React from 'react';
import { canRetryFresh, type LiveOutput, type ProjectChange, type TaskSnapshot } from '@workbench/contracts';
import { describeAgent, type CliChoice } from '@workbench/cli';
import { memberStates } from '@workbench/member-status';
import { TaskActions } from '../advanced';
import { Confirm } from '../advanced/common';
import { Team } from './team';
import { Conversation } from './conversation';
import { Icon } from './icons';
import { describeError, Launch, type TaskProps } from './launch';

interface MemberProps extends TaskProps {
    output: LiveOutput;
}

interface DetailProps extends MemberProps {
    reload(): void;
}

interface DecisionState {
    text: string;

    error: string;

    bBusy: boolean;

    bAdjust: boolean;

    choices: CliChoice[];
}

class Decision extends React.Component<DetailProps, DecisionState> {
    public state: DecisionState = {
        text: '', error: '', bBusy: false, bAdjust: false, choices: this.props.task.choices ?? [],
    };

    public render(): React.ReactElement {

        const { task, t } = this.props;
        const { status, execution } = task;
        const { error, bBusy } = this.state;
        let controls: React.ReactNode = null;
        let editor: React.ReactNode = null;

        if (status === 'running' || status === 'preparing') {
            controls = this.confirm('interrupt', 'wbStop', 'wbStopWarn');
            if (execution) {
                if (['plan', 'plan_review', 'code', 'code_review'].includes(execution.stage)) {
                    editor = this.editor('instruct', 'wbInstruct');
                }
            }
        } else if (status === 'failed' || status === 'interrupted') {
            controls = this.retry();
            editor = this.editor('notes', 'wbNote');
        } else if (status === 'execution_failed' || status === 'execution_interrupted') {
            controls = this.recover();
            editor = this.editor('notes', 'wbNote');
        } else if (status === 'awaiting_review') {
            let warning = 'wbApprovePlan';

            if (execution) {
                if (execution.stage === 'code_review') {
                    warning = execution.directory ? 'wbApproveWrite' : 'wbApproveCode';
                }
            }

            controls = this.confirm('accept', 'wbAccept', warning);
            editor = this.editor('revise', 'wbReturn');
        } else {
            editor = this.editor('notes', 'wbNote');
        }

        return <div className="wb-dock">
            <div className="wb-progress">
                {progress(this.props)}
                {status === 'ready' && <Launch {...this.props} />}
                {controls && <fieldset className="wb-controls" disabled={bBusy}>{controls}</fieldset>}
                {results(this.props)}
            </div>
            {error && <div role="alert" className="wb-error">{error}</div>}
            {bBusy && <small role="status">{t('wbLoading')}</small>}
            <TaskActions {...this.props} onChange={this.props.reload} />
            {editor}
        </div>;
    }

    private confirm(action: string, label: string, warning: string): React.ReactElement {

        const { task, t } = this.props;

        return <Confirm key={`${action}-${task.sequence}`} t={t} label={t(label)}
            detail={t(warning)} run={this.send.bind(this, action)} />;
    }

    private editor(action: string, label: string): React.ReactElement {

        const { t } = this.props;
        const { text, bBusy } = this.state;
        const bNote = action === 'notes';
        const hint = action === 'revise' ? 'wbFeedback' : label;
        let description = t('wbLocal');

        if (action === 'instruct') {
            description = t('wbReplan');
        } else if (action === 'revise') {
            description = t('wbReturnHint');
        }

        return <fieldset disabled={bBusy} className="wb-composer">
            <textarea rows={2} aria-label={t(hint)} placeholder={t(bNote ? 'wbChat' : hint)}
                maxLength={4000} value={text} onChange={this.message.bind(this)}
                onKeyDown={bNote ? this.sendNote.bind(this) : undefined} />
            <footer>
                <span>{bNote && <Icon name="lock" size={14} />}{description}</span>
                <small>{t(bNote ? 'wbEnter' : 'wbNewLine')}</small>
                <button className="wb-primary" disabled={!text.trim()} onClick={this.send.bind(this, action)}>
                    <Icon name="send" size={16} />{t(bNote ? 'wbSend' : label)}
                </button>
            </footer>
        </fieldset>;
    }

    private sendNote(event: React.KeyboardEvent<HTMLTextAreaElement>): void {

        if (event.key === 'Enter') {
            if (!event.nativeEvent.isComposing) {
                if (!event.shiftKey) {
                    event.preventDefault();

                    if (this.state.text.trim()) {
                        void this.send('notes');
                    }
                }
            }
        }
    }

    private retry(): React.ReactElement {

        const { t, catalog } = this.props;
        const { bAdjust, choices } = this.state;

        return <>
            <p>{t('wbCheckWarn')}</p>
            {bAdjust && <Team t={t} catalog={catalog} choices={choices} onChange={this.team.bind(this)} />}
            <div className="wb-line">
                <button onClick={this.adjust.bind(this)}>{t(bAdjust ? 'wbCancel' : 'wbAdjust')}</button>
                {(!bAdjust || choices.length > 0) && this.confirm('retry', 'wbCheck', 'wbCheckWarn')}
            </div>
        </>;
    }

    private recover(): React.ReactElement {

        const { task } = this.props;
        const { execution } = task;
        const bCanRetry = canRetryFresh(task);
        let other: React.ReactNode = null;

        if (bCanRetry) {
            other = this.confirm('retry_fresh', 'wbFresh', 'wbWarn');
        } else if (execution) {
            if (execution.pendingHash) {
                other = this.confirm('confirm_checks', 'wbScripts', 'wbScriptWarn');
            } else if (execution.stage === 'apply') {
                other = this.confirm('regenerate', 'wbRegen', 'wbWrite');
            }
        }

        return <>
            {bCanRetry && execution && <div className="wb-recovery">
                <p>{this.props.t('wbRecoverHint')}</p>
                <code>{this.props.t('wbSession')} · {execution.authorSession}</code>
            </div>}
            <div className="wb-line wb-retry">
                {other}
                {this.confirm('resume', 'wbResume', 'wbWarn')}
            </div>
        </>;
    }

    private team(choices: CliChoice[]): void {

        this.setState({ choices });
    }

    private adjust(): void {

        this.setState({ bAdjust: !this.state.bAdjust, choices: this.props.task.choices ?? [] });
    }

    private message(event: React.ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ text: event.target.value });
    }

    private async send(action: string): Promise<void> {

        const { task, api, onBusy, onSaved, reload } = this.props;
        const { text, bAdjust, choices } = this.state;
        let path = action;
        let data: object = {};

        if (action === 'notes' || action === 'instruct') {
            data = { text };
        } else if (action === 'interrupt') {
            data = { confirmed: true };
        } else if (action === 'retry') {
            if (bAdjust) {
                data = { choices };
            }
        } else {
            path = 'execute';
            data = { action };

            if (action === 'revise') {
                data = { action, feedback: text };
            }
        }

        this.setState({ bBusy: true, error: '' });
        onBusy(true);

        try {
            const saved = await api.request<TaskSnapshot>(`/api/tasks/${task.id}/${path}`, 'POST', {
                expectedSequence: task.sequence, ...data,
            });
            this.setState({ text: '' });
            onSaved(saved);
        } catch (error) {
            this.setState({ error: describeError(error) });
            reload();
        } finally {
            this.setState({ bBusy: false });
            onBusy(false);
        }
    }
}

function showChanges(changes: ProjectChange[], props: TaskProps): React.ReactElement[] {

    const rows = [];

    for (const change of changes) {
        rows.push(<details key={change.path}>
            <summary>{change.operation} {change.path} {change.destination && `→ ${change.destination}`}</summary>
            <div className="wb-compare">
                <div><small>{props.t('wbBefore')}</small><pre>{change.before}</pre></div>
                <div><small>{props.t('wbAfter')}</small><pre>{change.after}</pre></div>
            </div>
        </details>);
    }

    return rows;
}

function memberBadge(status: string, t: TaskProps['t']): React.ReactElement {

    return <span className="wb-member-state" data-state={status}>{t(`wbMember_${status}`)}</span>;
}

function memberStrip({ task, output, t }: MemberProps): React.ReactNode {

    const items = [];

    for (const { id, name, index, status } of memberStates(task, output)) {
        const role = index === 0 ? t('wbLead') : `${t('wbReviewer')} ${index}`;
        items.push(<span className="wb-member" key={id}>
            <span title={name}>{role} · {name}</span>
            {memberBadge(status, t)}
        </span>);
    }

    return items.length > 0 && <div className="wb-member-strip" role="group" aria-label={t('wbMemberStates')} tabIndex={0}>
        {items}
    </div>;
}

export function Members(props: MemberProps): React.ReactElement {

    const { task, output, t } = props;
    const states = memberStates(task, output);
    const members = [];

    const choices = task.choices ?? [];

    for (const { id, index, name, status, binding } of states) {
        const choice = choices[index];
        let label = name;
        let options: React.ReactNode = null;
        let failure: React.ReactNode = null;

        if (binding) {
            const { verification, config, effort, bFast } = binding;
            label = describeAgent(config, verification);
            options = <>
                {effort && ` · ${effort}`}
                {bFast !== undefined && ` · ${t('wbFast')} ${t(bFast ? 'wbOn' : 'wbOff')}`}
            </>;

            if (!verification.bPassed) {
                failure = <p className="wb-error">{verification.message}</p>;
            }
        } else if (choice) {
            const prefix = choice.agentName ? `${choice.agentName} · ` : '';
            label = `${prefix}${choice.provider} / ${choice.model}`;
        }

        members.push(<div key={id}>
            <strong>{t(index ? 'wbReviewer' : 'wbLead')}</strong> · {label}{options}
            {memberBadge(status, t)}
            {failure}
        </div>);
    }

    return <div className="wb-stack">{members}</div>;
}

function progress(props: DetailProps): React.ReactElement {

    const { task, t } = props;
    const { preparation, execution, status } = task;

    return <div className="wb-phase">
        {execution && <>
            <strong>{t(`wbStage_${execution.stage}`)} · {t('wbRound').replace('%n', String(execution.round))}</strong>
            {execution.message && <p>{execution.message}</p>}
            {execution.directory && <p>{execution.directory}</p>}
            {execution.repairLog && <details>
                <summary>{t('wbRepairLog')}</summary><pre>{execution.repairLog}</pre>
            </details>}
        </>}
        {preparation && !execution && <>
            <strong>{t(`wbStatus_${status ?? 'ready'}`)} · {preparation.completed} / {preparation.total}</strong>
            <progress value={preparation.completed} max={preparation.total} aria-label={t('wbStatus_preparing')} />
            <p>{preparation.message}</p>
        </>}
        {!preparation && !execution && <strong>{t(`wbStatus_${status ?? 'ready'}`)}</strong>}
    </div>;
}

function results(props: DetailProps): React.ReactNode {

    const { task, t } = props;
    const { execution } = task;
    let content: React.ReactNode = null;

    if (execution) {
        const reviews = [];
        const bReview = task.status === 'awaiting_review';

        for (const review of execution.reviews) {
            reviews.push(<article key={reviews.length}>
                <strong>{review.reviewer} · {t(review.verdict === 'accept' ? 'wbAccept' : 'wbReturn')}</strong>
                <pre>{review.reason}</pre>
            </article>);
        }

        content = <>
            {execution.plan && <details open={bReview && !execution.result}>
                <summary>{t('wbPlan')}</summary><pre>{execution.plan}</pre>
            </details>}
            {execution.result && <details open={bReview || task.status === 'completed'}>
                <summary>{t('wbResult')}</summary><pre>{execution.result}</pre>
            </details>}
            {reviews.length > 0 && <details open={bReview}>
                <summary>{t('wbReviews')} · {reviews.length}</summary>{reviews}
            </details>}
            {execution.changes.length > 0 && <details open={bReview}>
                <summary>{t('wbChanges')} · {execution.changes.length}</summary>
                {showChanges(execution.changes, props)}
            </details>}
        </>;
    }

    return content;
}

export function Details(props: DetailProps): React.ReactElement {

    const { t, task, output } = props;
    const { status, execution } = task;
    let key = status;

    if (status === 'awaiting_review') {
        if (execution) {
            key = `${status}-${execution.stage}-${execution.round}`;
        }
    }

    return <div className="wb-form wb-details">
        {memberStrip(props)}
        <Conversation key={task.id} t={t} task={task} output={output} />
        <Decision key={key} {...props} />
    </div>;
}
