import React from 'react';
import { chooseModel, taskChoice, type CliChoice, type CliOverview, type CliOptions } from '@workbench/cli';
import type { ReviewModes, Settings, TaskSnapshot } from '@workbench/contracts';
import { taskReviewModes } from '@workbench/reviews';
import { TaskReviewSettings } from '@workbench/ReviewSettings';
import { RequestError, type WorkbenchProps, type LaunchOptions } from '../api';
import { Memory } from './context';
import { ProjectOptions } from '../advanced';
import { configurationName, roleHints, roleKey, supportsRole, Team } from './team';

export interface TaskProps extends WorkbenchProps {
    task: TaskSnapshot;

    catalog: CliOverview;

    onSaved(task: TaskSnapshot): void;

    onBusy(bBusy: boolean): void;

    onCopy?(fields: DraftFields): void;
}

export interface DraftFields {
    title: string;

    content: string;

    choices: CliChoice[];
}

interface LaunchState extends DraftFields {

    options: LaunchOptions;

    modes: ReviewModes;

    error: string;

    bSaving: boolean;

    bBusy: boolean;

    bDirty: boolean;

    bConflict: boolean;
}

function initialOptions(directory: string): LaunchOptions {

    return { directory, bBuild: false, bTest: false };
}

export function describeError(error: unknown): string {

    return error instanceof Error ? error.message : String(error);
}

function sameDraft(snapshot: TaskSnapshot, fields: DraftFields): boolean {

    let bSame = snapshot.status === 'draft';

    if (bSame) {
        bSame = snapshot.title === fields.title && snapshot.content === fields.content;
    }

    if (bSame) {
        const persisted = (snapshot.choices ?? []).map(taskChoice);
        bSame = JSON.stringify(persisted) === JSON.stringify(fields.choices.map(taskChoice));
    }

    return bSame;
}

export class Launch extends React.Component<TaskProps, LaunchState> {
    public state: LaunchState = {
        title: this.props.task.title,
        content: this.props.task.content,
        choices: this.props.task.choices ?? [],
        options: initialOptions(''),
        modes: {},
        error: '',
        bSaving: false,
        bBusy: false,
        bDirty: false,
        bConflict: false,
    };

    private readonly dialog = React.createRef<HTMLDialogElement>();

    private timer = 0;

    private sequence = this.props.task.sequence;

    private revision = 0;

    private bMounted = false;

    private bLinked = this.props.task.sequence > 0;

    private bWriting = false;

    public componentDidMount(): void {

        this.bMounted = true;
    }

    public hasPendingEdits(): boolean {

        return this.state.bDirty;
    }

    public componentDidUpdate(previous: TaskProps): void {

        const { task } = this.props;

        if (task.sequence !== previous.task.sequence) {
            if (task.sequence > this.sequence) {
                this.close();

                if (!this.state.bDirty) {
                    this.sequence = task.sequence;
                    this.setState({ title: task.title, content: task.content, choices: task.choices ?? [] });
                }
            }
        }
    }

    public componentWillUnmount(): void {

        this.bMounted = false;
        window.clearTimeout(this.timer);

        if (this.state.bDirty) {
            if (!this.state.bConflict) {
                if (!this.bWriting) {
                    void this.save();
                }
            }
        }
    }

    public render(): React.ReactElement {

        const { t, task } = this.props;
        const { options, bBusy, error, choices, bDirty, bSaving } = this.state;
        const bDraft = task.status === 'draft';
        const members = bDraft ? choices : task.bindings ?? [];
        const { repairLimit = 3 } = options;
        const labels = { plan: t('advPlanReview'), result: t('advResultReview'), code: t('advCodeReview') };
        let author = choices[0];

        if (!bDraft) {
            const [lead] = task.bindings ?? [];

            if (lead) {
                author = chooseModel(lead.config, lead.verification);
            }
        }

        let bDisabled = bBusy;

        if (!bDisabled) {
            bDisabled = members.length === 0;
        }

        if (bDraft) {
            if (!bDisabled) {
                bDisabled = bDirty || bSaving;
            }

            if (!bDisabled) {
                bDisabled = !this.state.title.trim() || !this.state.content.trim();
            }
        }

        const unsupported = this.unsupportedMembers(options.directory.trim());

        if (unsupported.length) {
            bDisabled = true;
        }

        return <fieldset disabled={bBusy} className="wb-stack wb-form">
            {bDraft && this.editor()}
            <div className="wb-stack">
                <label className="wb-stack">{t('wbProject')}
                    <input placeholder={t('wbPath')} value={options.directory} onChange={this.directory.bind(this)} />
                </label>
                <div className="wb-line">
                    <small className="wb-grow">{t(options.directory.trim() ? 'wbWrite' : 'wbNoWrite')}</small>
                    <button onClick={this.browse.bind(this)}>{t('wbBrowse')}</button>
                </div>
                {options.directory.trim() && <ProjectOptions {...this.props} key={options.directory.trim()}
                    author={author} options={options} onChange={this.options.bind(this)} />}
            </div>
            {bDraft && <Memory {...this.props} key={options.directory.trim()} directory={options.directory.trim()}
                content={this.state.content} onAttach={this.attach.bind(this)} />}
            {unsupported.length > 0 && <p className="wb-error" role="alert">
                {t('wbUnsupported')} · {unsupported.join(', ')}
            </p>}
            {error && <div className="wb-error" role="alert">{error}</div>}
            <button className="wb-primary" disabled={bDisabled} onClick={this.open.bind(this)}>{t('wbConfirm')}</button>
            <dialog ref={this.dialog} aria-label={t('wbConfirm')}>
                <div className="wb-stack">
                    <h2>{t('wbConfirm')}</h2>
                    <strong>{this.state.title}</strong>
                    <ol>{this.members()}</ol>
                    {roleHints(members, t)}
                    <p>{t('wbWarn')}</p>
                    <strong>{options.directory.trim()}</strong>
                    <p>{t(options.directory.trim() ? 'wbWrite' : 'wbNoWrite')}</p>
                    <TaskReviewSettings modes={this.state.modes} directory={options.directory.trim()} labels={labels}
                        title={t('wbTaskReviewModes')} onChange={this.changeReviewModes.bind(this)} />
                    <small>{t('wbTaskReviewHint')}</small>
                    {options.bBuild && <span>{t('wbStage_build')}</span>}
                    {options.bTest && <span>{t('wbStage_test')}</span>}
                    {(options.bBuild || options.bTest) && <>
                        <span>{t('advLimit')} · {repairLimit}</span>
                        {repairLimit > 0 && <small>{t('advRepair')}</small>}
                    </>}
                    <div className="wb-line">
                        <button onClick={this.close.bind(this)}>{t('wbCancel')}</button>
                        <button className="wb-primary" disabled={bDisabled} onClick={this.submit.bind(this)}>{t('wbRun')}</button>
                    </div>
                </div>
            </dialog>
        </fieldset>;
    }

    private unsupportedMembers(directory: string): string[] {

        const { task, catalog } = this.props;
        const names = [];

        if (task.status === 'draft') {
            for (const [index, choice] of this.state.choices.entries()) {
                for (const { config } of catalog.entries) {
                    if (choice.id === config.id) {
                        if (!supportsRole(config, index, Boolean(choice.bExecutor), directory)) {
                            names.push(config.name);
                        }

                        break;
                    }
                }
            }
        } else {
            for (const [index, binding] of (task.bindings ?? []).entries()) {
                if (!supportsRole(binding.config, index, Boolean(binding.bExecutor), directory)) {
                    names.push(binding.config.name);
                }
            }
        }

        return names;
    }

    private settings(options: CliOptions): string {

        const { t } = this.props;
        let text = '';

        if (options.bFast !== undefined) {
            text += ` · ${t('wbFast')} ${t(options.bFast ? 'wbOn' : 'wbOff')}`;
        }

        if (options.effort) {
            text += ` · ${t('wbEffort')} ${options.effort}`;
        }

        return text;
    }

    private members(): React.ReactElement[] {

        const { task, t, catalog } = this.props;
        const rows = [];

        if (task.status === 'draft') {
            for (const [index, choice] of this.state.choices.entries()) {
                const name = configurationName(catalog, choice.id);
                const label = `${name} · ${choice.provider} / ${choice.model}${this.settings(choice)}`;
                rows.push(<li key={index}>{t(roleKey(index, choice))} · {label}</li>);
            }
        } else {
            for (const [index, binding] of (task.bindings ?? []).entries()) {
                const { config, verification } = binding;
                const label = `${config.name} · ${verification.provider} / ${verification.model}${this.settings(binding)}`;
                rows.push(<li key={index}>{t(roleKey(index, binding))} · {label}</li>);
            }
        }

        return rows;
    }

    private editor(): React.ReactElement {

        const { t, catalog } = this.props;
        const { title, content, choices, bSaving, bDirty, bConflict, error } = this.state;
        let status = this.sequence ? 'wbSaved' : 'wbAuto';

        if (bSaving || bDirty) {
            status = 'wbSaving';
        }

        return <>
            <div className="wb-line">
                <h2 className="wb-grow">{t(this.sequence ? 'wbStatus_draft' : 'wbNew')}</h2>
                {bConflict && <button onClick={this.copy.bind(this)}>{t('wbCopy')}</button>}
                {bDirty && error && !bConflict && <button onClick={this.save.bind(this)}>{t('wbRetry')}</button>}
                {!error && <small role="status">{t(status)}</small>}
            </div>
            <label className="wb-stack">{t('wbName')}
                <input maxLength={120} value={title} placeholder={t('wbNameHint')} onChange={this.title.bind(this)} />
            </label>
            <label className="wb-stack">{t('wbBrief')}
                <textarea rows={6} maxLength={50000} value={content} placeholder={t('wbBriefHint')} onChange={this.content.bind(this)} />
            </label>
            <Team t={t} catalog={catalog} choices={choices} onChange={this.team.bind(this)} />
        </>;
    }

    private title(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ title: event.target.value }, this.scheduleSave);
    }

    private content(event: React.ChangeEvent<HTMLTextAreaElement>): void {

        this.attach(event.target.value);
    }

    private attach(content: string): void {

        this.setState({ content }, this.scheduleSave);
    }

    private team(choices: CliChoice[]): void {

        this.setState({ choices }, this.scheduleSave);
    }

    public scheduleSave(): void {

        this.revision += 1;
        window.clearTimeout(this.timer);

        if (!this.state.bConflict) {
            this.props.onBusy(true);
            this.setState({ bDirty: true, error: '' });
            this.timer = window.setTimeout(this.save.bind(this), 450);
        }
    }

    private copy(): void {

        const { title, content, choices } = this.state;

        if (this.props.onCopy) {
            this.props.onCopy({ title, content, choices });
        }
    }

    private async persist(fields: DraftFields): Promise<TaskSnapshot> {

        const { api, task } = this.props;
        let saved = task;

        try {
            saved = await api.request('/api/drafts/' + task.id, 'PUT', { ...fields, expectedSequence: this.sequence });
        } catch (error) {
            // A disconnected client may have missed a successful write. Never adopt a different editor's content.
            let bRecovered = false;

            if (error instanceof RequestError) {
                if (error.status === 409 || error.status >= 500) {
                    try {
                        const latest = await api.request<TaskSnapshot>('/api/tasks/' + task.id);

                        if (sameDraft(latest, fields)) {
                            saved = latest;
                            bRecovered = true;
                        }
                    } catch {
                        // Preserve the initial write error.
                    }
                }
            }

            if (!bRecovered) {
                throw error;
            }
        }

        return saved;
    }

    private async save(): Promise<void> {

        if (this.bWriting) {
            return;
        }

        this.bWriting = true;
        const { api, onBusy, onSaved, sessionId } = this.props;
        const { title, content, choices } = this.state;
        const revision = this.revision;

        if (this.bMounted) {
            this.setState({ bSaving: true });
        }

        try {
            const saved = await this.persist({ title, content, choices });
            this.sequence = saved.sequence;

            if (!this.bLinked) {
                await api.select(sessionId, saved.id);
                this.bLinked = true;
            }

            if (this.bMounted) {
                const bDirty = revision !== this.revision;
                this.setState({ bSaving: false, bDirty, error: '' });
                onSaved(saved);
                onBusy(bDirty);
            }

            if (revision !== this.revision) {
                window.clearTimeout(this.timer);
                this.timer = window.setTimeout(this.save.bind(this), 0);
            }
        } catch (error) {
            if (this.bMounted) {
                let bConflict = false;

                if (error instanceof RequestError) {
                    bConflict = error.status === 409;
                }

                window.clearTimeout(this.timer);
                this.setState({ error: describeError(error), bSaving: false, bConflict });
                onBusy(false);
            }
        } finally {
            this.bWriting = false;
        }
    }

    private directory(event: React.ChangeEvent<HTMLInputElement>): void {

        this.options(initialOptions(event.target.value));
    }

    private options(options: LaunchOptions): void {

        this.setState({ options });
    }

    private async browse(): Promise<void> {

        this.setState({ bBusy: true, error: '' });

        try {
            const { directory } = await this.props.api.request<{ directory: string }>('/api/directory', 'POST', {});

            if (directory) {
                this.options(initialOptions(directory));
            }
        } catch (error) {
            this.setState({ error: describeError(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private changeReviewModes(modes: ReviewModes): void {

        this.setState({ modes });
    }

    private async open(): Promise<void> {

        const sequence = this.props.task.sequence;
        this.setState({ bBusy: true, error: '' });

        try {
            const settings = await this.props.api.request<Settings>('/api/settings');

            if (this.bMounted) {
                if (sequence === this.props.task.sequence) {
                    const modes = taskReviewModes(settings, this.state.options.directory.trim());
                    this.setState({ modes }, this.showConfirmation);
                }
            }
        } catch (error) {
            this.setState({ error: describeError(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private showConfirmation(): void {

        const dialog = this.dialog.current;

        if (dialog) {
            dialog.showModal();
        }
    }

    private close(): void {

        const dialog = this.dialog.current;

        if (dialog) {
            dialog.close();
        }
    }

    private async submit(): Promise<void> {

        const { api, task, onBusy, onSaved } = this.props;
        const { title, content, choices, options } = this.state;
        const directory = options.directory.trim();
        const launch = { ...options, directory, ...taskReviewModes(this.state.modes, directory) };
        this.close();
        this.setState({ bBusy: true, error: '' });
        onBusy(true);

        try {
            let saved: TaskSnapshot;

            if (task.status === 'draft') {
                saved = await api.request('/api/tasks', 'POST', {
                    ...launch, title, content, choices, draftId: task.id, expectedSequence: this.sequence, bExecute: true,
                });
            } else {
                saved = await api.request(`/api/tasks/${task.id}/execute`, 'POST', {
                    ...launch, action: 'start', expectedSequence: task.sequence,
                });
            }

            onSaved(saved);
        } catch (error) {
            let bRecovered = false;

            if (error instanceof RequestError) {
                if (error.status === 409 || error.status >= 500) {
                    // A lost reply can hide a successful launch. Re-read the same id, never replay the POST.
                    try {
                        const latest = await api.request<TaskSnapshot>('/api/tasks/' + task.id);

                        if (latest.status !== task.status) {
                            bRecovered = true;
                            onSaved(latest);
                        }
                    } catch {
                        // Keep the original failure visible until the service reconnects.
                    }
                }
            }

            if (!bRecovered) {
                this.setState({ error: describeError(error) });
            }
        } finally {
            onBusy(false);
            this.setState({ bBusy: false });
        }
    }
}
