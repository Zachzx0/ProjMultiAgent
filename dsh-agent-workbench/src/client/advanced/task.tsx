import React from 'react';
import { chooseModel, describeAgent, type CliBinding, type CliChoice, type CliOverview } from '@workbench/cli';
import type { Execution, TaskSnapshot } from '@workbench/contracts';
import { Confirm, errorMessage, type PanelProps } from './common';

interface TaskProps extends PanelProps {
    task: TaskSnapshot;
}

interface TaskState {
    bBusy: boolean;

    error: string;

    diff: string;

    diffSequence: number;

    member: string;

    action: string;

    model: string;

    text: string;

    message: string;

    models: Map<string, string>;
}

function isVerified(binding: CliBinding): boolean {

    return binding.verification.bPassed;
}

function canContact(bindings: CliBinding[]): boolean {

    let bReady = bindings.length > 0;

    if (bReady) {
        bReady = bindings.every(isVerified);
    }

    return bReady;
}

function canEdit(task: TaskSnapshot): boolean {

    let bEditable = ['running', 'execution_failed', 'execution_interrupted', 'awaiting_review'].includes(task.status ?? '');

    if (bEditable) {
        bEditable = false;

        if (task.execution) {
            bEditable = ['plan', 'plan_review', 'code', 'code_review'].includes(task.execution.stage);
        }
    }

    return bEditable;
}

interface ControlProps extends TaskProps {
    bContact: boolean;

    bEditable: boolean;

    gitExecution?: Execution;
}

class TaskControls extends React.Component<ControlProps, TaskState> {
    public state: TaskState = {
        bBusy: false, error: '', diff: '', diffSequence: -1, member: '', action: '', model: '',
        text: '', message: this.props.task.title.slice(0, 200), models: new Map(),
    };

    private readonly dialog = React.createRef<HTMLDialogElement>();

    public render(): React.ReactElement {

        const { task, t, bContact, bEditable, gitExecution } = this.props;
        const { action, bBusy, error } = this.state;
        let title = t('advActions');
        let content = <></>;

        if (action === 'git') {
            title = t('advGit');

            if (gitExecution) {
                content = this.git(gitExecution);
            }
        } else if (action) {
            const bManage = ['replace', 'remove'].includes(action);
            title = t(bManage ? 'advManage' : `adv${action}`);
            content = this.members(task.bindings ?? []);
        }

        return <>
            <div className="wb-agent-bar" role="group" aria-label={t('advActions')}>
                {bContact && this.trigger('chat', 'advMention')}
                {bEditable && this.trigger('instruct', 'advinstruct')}
                {bEditable && this.trigger('replace', 'advManage')}
                {gitExecution && this.trigger('git', 'advGit')}
            </div>
            <dialog className="wb-agent-dialog" ref={this.dialog} aria-label={title} onCancel={this.cancel.bind(this)}>
                <div className="wb-agent-heading">
                    <h2>{title}</h2>
                    <button type="button" aria-label={t('advClose')} disabled={bBusy} onClick={this.close.bind(this)}>×</button>
                </div>
                <fieldset disabled={bBusy}>{content}</fieldset>
                {bBusy && <p role="status">{t('advBusy')}</p>}
                {error && <p role="alert">{error}</p>}
            </dialog>
        </>;
    }

    private trigger(action: string, label: string): React.ReactElement {

        return <button type="button" data-action={action} aria-haspopup="dialog" disabled={this.state.bBusy}
            onClick={this.open.bind(this, action)}>{this.props.t(label)}</button>;
    }

    private open(action: string): void {

        this.setState({ action }, this.showDialog);
    }

    private showDialog(): void {

        const dialog = this.dialog.current;

        if (dialog) {
            dialog.showModal();

            if (this.state.action === 'replace') {
                void this.loadModels();
            }
        }
    }

    private cancel(event: React.SyntheticEvent<HTMLDialogElement>): void {

        event.preventDefault();

        if (!this.state.bBusy) {
            this.close();
        }
    }

    private close(): void {

        const dialog = this.dialog.current;

        if (dialog) {
            dialog.close();
        }

        this.setState({ action: '', text: '', member: '', model: '', error: '', diff: '' });
    }

    private async loadModels(): Promise<void> {

        this.setState({ bBusy: true, error: '', model: '', models: new Map() });

        try {
            const overview = await this.props.api.request<CliOverview>('/api/cli');
            const models = new Map<string, string>();

            for (const { config } of overview.entries) {
                for (const item of config.models) {
                    const choice = chooseModel(config, item);
                    models.set(JSON.stringify(choice), describeAgent(config, item));
                }
            }

            this.setState({ models });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async send(route: string, data: object, bPreview = false): Promise<void> {

        const { task, api, onChange, t } = this.props;
        const path = `/api/tasks/${encodeURIComponent(task.id)}/${route}`;
        const body = { ...data, confirmed: true, expectedSequence: task.sequence };

        this.setState({ bBusy: true, error: '', diff: '' });

        try {
            if (bPreview) {
                const response = await api.request<{ diff: string }>(path, 'POST', body);
                this.setState({ diff: response.diff || t('advNoDiff'), diffSequence: task.sequence });
            } else {
                await api.request<TaskSnapshot>(path, 'POST', body);
                await onChange();

                if (route === 'agents') {
                    this.close();
                }
            }
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private git(execution: Execution): React.ReactElement {

        const { task, t } = this.props;
        const { message, diff, diffSequence } = this.state;
        const { directory, commitId, revertId } = execution;
        const body = { action: 'commit', message: message.trim() };
        let controls = <></>;

        if (commitId) {
            controls = <>
                <p>{t('advCommitted')} · {commitId}</p>
                {revertId && <p>{t('advReverted')} · {revertId}</p>}
                {!revertId && <Confirm key={task.sequence} label={t('advRevert')} t={t}
                    detail={`${t('advRevertWarning')}\n${directory}\n${commitId}`}
                    run={this.send.bind(this, 'git', { action: 'revert', message: '' })} />}
            </>;
        } else {
            controls = <>
                <label>{t('advMessage')}<input value={message} maxLength={200} onChange={this.changeMessage.bind(this)} /></label>
                <button type="button" onClick={this.send.bind(this, 'git', { action: 'diff', message: '' }, true)}>
                    {t('advDiff')}
                </button>
                {body.message && <Confirm key={JSON.stringify([task.sequence, body])}
                    label={t('advCommit')} t={t} detail={`${t('advCommitWarning')}\n${directory}\n${body.message}`}
                    run={this.send.bind(this, 'git', body)} />}
                {diff && diffSequence === task.sequence && <pre>{diff}</pre>}
            </>;
        }

        return <section>{controls}</section>;
    }

    private changeMessage(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ message: event.currentTarget.value });
    }

    private changeText(event: React.ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ text: event.currentTarget.value });
    }

    private select(event: React.ChangeEvent<HTMLSelectElement>): void {

        const { name, value } = event.currentTarget;

        if (name === 'action') {
            this.setState({ action: value, text: '', model: '', error: '' });

            if (value === 'replace') {
                void this.loadModels();
            }
        } else if (name === 'member') {
            if (this.state.member === '') {
                this.setState({ member: value });
            } else {
                this.setState({ member: value, text: '', model: '', error: '' });
            }
        } else {
            this.setState({ model: value });
        }
    }

    private notice(action: string, member: number): string {

        const { t, task } = this.props;
        let detail = t('advChatWarning');

        if (action !== 'chat') {
            detail = t('advEditWarning');

            if (action === 'instruct') {
                detail += t(member === 0 ? 'advLeadInstruction' : 'advReviewInstruction');
            } else if (action === 'replace') {
                detail += t('advReplaceWarning');

                if (member === 0) {
                    detail += t('advClear');
                }
            } else if (member === 0) {
                detail = t('advStop');
            } else if ((task.bindings ?? []).length === 2) {
                detail += t('advSelfReview');
            }
        }

        return detail;
    }

    private members(bindings: CliBinding[]): React.ReactElement {

        const { t, task } = this.props;
        const { action, member, model, text, models } = this.state;
        const actions = ['chat'];
        const targets = [];
        const available = [];
        const choices = [];
        const selected = Number(member);
        let recipient = '';

        if (this.props.bEditable) {
            actions.push('instruct', 'replace', 'remove');
        }

        for (const [index, binding] of bindings.entries()) {
            const role = index === 0 ? t('advLead') : `${t('advReviewer')} ${index}`;
            const label = `${role} · ${describeAgent(binding.config, binding.verification)}`;
            targets.push(<option key={index} value={index}>{label}</option>);

            if (member === String(index)) {
                recipient = label;
            }
        }

        if (['replace', 'remove'].includes(action)) {
            for (const name of ['replace', 'remove']) {
                choices.push(<option key={name} value={name}>{t(`adv${name}`)}</option>);
            }
        }

        for (const [key, label] of models) {
            available.push(<option key={key} value={key}>{label}</option>);
        }

        const change = this.select.bind(this);
        const bText = action === 'chat' || action === 'instruct';
        let bAllowed = actions.includes(action);
        let bPaused = false;
        const replacement: { choice?: CliChoice } = {};

        if (!recipient) {
            bAllowed = false;
        } else if (bText) {
            if (!text.trim()) {
                bAllowed = false;
            }
        } else if (action === 'replace') {
            if (models.has(model)) {
                replacement.choice = JSON.parse(model);
                recipient += ` → ${models.get(model)}`;
            } else {
                bAllowed = false;
            }
        } else if (selected === 0) {
            if (task.status !== 'running') {
                bAllowed = false;
                bPaused = true;
            }
        }

        const data = { action, member: selected, ...replacement, text: bText ? text.trim() : undefined };
        const detail = [recipient, data.text, this.notice(action, selected)].filter(Boolean).join('\n');

        return <section>
            <label>{t('advMember')}<select name="member" value={member} onChange={change}>
                <option value="">{t('advChoose')}</option>{targets}
            </select></label>
            {choices.length > 0 && <label>{t('advAction')}
                <select name="action" value={action} onChange={change}>{choices}</select>
            </label>}
            {bText && <textarea aria-label={t('advText')} rows={3} value={text} onChange={this.changeText.bind(this)} />}
            {action === 'replace' && <label>{t('advModel')}<select name="model" value={model} onChange={change}>
                <option value="">{t('advChoose')}</option>{available}
            </select></label>}
            {bPaused && <p>{t('advPaused')}</p>}
            {bAllowed && <Confirm key={JSON.stringify([task.sequence, data])} t={t} label={t(`adv${action}`)}
                detail={detail} run={this.send.bind(this, 'agents', data)} />}
        </section>;
    }
}

export function TaskActions(props: TaskProps): React.ReactElement {

    const { task } = props;
    const { bindings = [] } = task;
    const phases = ['ready', 'running', 'execution_failed', 'execution_interrupted', 'awaiting_review', 'completed'];
    let content = <></>;

    let bContact = false;
    let gitExecution;

    if (phases.includes(task.status ?? '')) {
        bContact = canContact(bindings);

        if (task.status === 'completed') {
            if (task.execution) {
                if (task.execution.gitBase) {
                    gitExecution = task.execution;
                }
            }
        }
    }

    let bVisible = bContact;

    if (gitExecution) {
        bVisible = true;
    }

    if (bVisible) {
        let bEditable = false;

        if (bContact) {
            bEditable = canEdit(task);
        }

        const gitBase = gitExecution ? gitExecution.gitBase : '';
        const key = JSON.stringify([task.id, bindings, bEditable, gitBase]);

        content = <TaskControls {...props} key={key} bContact={bContact}
            bEditable={bEditable} gitExecution={gitExecution} />;
    }

    return content;
}
