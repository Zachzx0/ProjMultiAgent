import React from 'react';
import { chooseModel, type CliConfig, type CliEntry, type CliModel, type CliOverview } from '@workbench/cli';
import { idleReminderMinutes, type Settings } from '@workbench/contracts';
import { ReviewSettings } from '@workbench/ReviewSettings';
import { Confirm, errorMessage, readLines, type PanelProps } from './common';
import { managedModel, modelCapabilities } from '../workspace/team';
import { Handoff, Suggestion } from './tools';

interface SettingsState {
    bBusy: boolean;

    error: string;

    notice: string;

    overview?: CliOverview;

    draft?: CliConfig;

    original?: Settings;

    settings?: Settings;
}

interface ConfigurationProps extends PanelProps {
    section?: string;
}

export class Configuration extends React.Component<ConfigurationProps, SettingsState> {
    public state: SettingsState = { bBusy: false, error: '', notice: '' };

    public componentDidMount(): void {

        void this.load();
    }

    public render(): React.ReactElement {

        const { t, section } = this.props;
        const { draft, overview, settings, bBusy, error, notice } = this.state;
        let body = <></>;

        if (overview) {
            if (draft) {
                body = this.editor(draft, overview);
            } else {
                body = this.catalog(overview);
            }
        }

        return <fieldset disabled={bBusy}>
            {!draft && <button type="button" onClick={this.load.bind(this)}>{t('advReload')}</button>}
            {section !== 'wbWorkflow' && body}
            {section !== 'wbCli' && !draft && settings && this.limits(settings)}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {bBusy && <p role="status">{t('advBusy')}</p>}
        </fieldset>;
    }

    private async load(): Promise<void> {

        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const { api } = this.props;
            const overview = await api.request<CliOverview>('/api/cli');
            this.setState({ overview });
            const settings = await api.request<Settings>('/api/settings');
            this.setState({ settings, original: settings });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async saveLimits(): Promise<void> {

        const { api, onChange, t } = this.props;
        const { settings, original } = this.state;

        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const next = await api.request<Settings>('/api/settings', 'PUT', { ...settings, expectedSettings: original });
            this.setState({ settings: next, original: next, notice: t('advSaved') });
            onChange();
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private changeReviewSettings(settings: Settings): void {

        this.setState({ settings, notice: '', error: '' });
    }

    private limits(settings: Settings): React.ReactElement {

        const { t } = this.props;
        const { bBusy, original } = this.state;
        const labels = { plan: t('advPlanReview'), result: t('advResultReview'), code: t('advCodeReview') };
        const minutes = idleReminderMinutes.join(t('advMinuteSeparator'));

        return <details open={this.props.section === 'wbWorkflow'}>
            <summary>{t('advLimits')}</summary>
            <p>{t('advReviewScope')}</p>
            <ReviewSettings settings={settings} original={original ?? settings} labels={labels}
                continuous={t('advContinuous')} limitSuffix={t('advRounds')} bDisabled={bBusy}
                onChange={this.changeReviewSettings.bind(this)} />
            <p>{t('advContinuousHint')}</p>
            <p>{t('advIdleReminders').replace('{minutes}', minutes)}</p>
            <button type="button" onClick={this.saveLimits.bind(this)}>{t('advSave')}</button>
        </details>;
    }

    private async operate(action: string, data?: object): Promise<void> {

        const { api, t, onChange } = this.props;
        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            if (action === 'scan') {
                const overview = await api.request<CliOverview>('/api/cli/scan', 'POST', {});
                this.setState({ overview, notice: t('advScanned') });
            } else {
                if (action !== 'refresh') {
                    await api.request(`/api/cli/${action}`, 'POST', data);
                    this.setState({ draft: undefined, notice: t('advUpdated') });
                }

                const overview = await api.request<CliOverview>('/api/cli');
                this.setState({ overview });
            }

            onChange();
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private edit(draft?: CliConfig): void {

        this.setState({ draft, error: '', notice: '' });
    }

    private catalog(overview: CliOverview): React.ReactElement {

        const { t } = this.props;
        const items = [];
        const add = [];

        for (const template of overview.templates) {
            if (template.key === 'custom') {
                add.push(<button key={template.key} type="button"
                    onClick={this.edit.bind(this, { ...template.config, name: '' })}>{t('advAdd')}</button>);
            }
        }

        for (const entry of overview.entries) {
            const { config, check } = entry;
            const { id, revision } = config;
            const identity = { id, revision };
            const bManaged = managedModel(config);
            const models = [];

            for (const model of config.models) {
                models.push(this.modelRow(entry, model));
            }

            items.push(<details key={JSON.stringify(identity)}>
                <summary>{config.name} · {models.length} · {check.version || check.message}</summary>
                <p>{modelCapabilities(config, t)}</p>
                {!bManaged && <p>{config.executable}</p>}
                <p>{check.message}</p>
                {!bManaged && <button type="button" onClick={this.edit.bind(this, config)}>{t('advEdit')}</button>}
                <button type="button" onClick={this.operate.bind(this, 'check', identity)}>{t('advCheck')}</button>
                {!bManaged && <Confirm t={t} label={t('advDelete')} detail={`${config.name}\n${t('advDeleteWarning')}`}
                    run={this.operate.bind(this, 'remove', identity)} />}
                {models}
            </details>);
        }

        return <>
            <button type="button" onClick={this.operate.bind(this, 'scan', {})}>{t('advScan')}</button>
            {add}
            {!items.length && <p>{t('advEmpty')}</p>}
            {items}
            <Handoff {...this.props} entries={overview.entries} refresh={this.operate.bind(this, 'refresh')} />
        </>;
    }

    private modelRow(entry: CliEntry, model: CliModel): React.ReactElement {

        const { t } = this.props;
        const choice = chooseModel(entry.config, model);
        const label = [model.agentName, model.provider, model.model].filter(Boolean).join(' · ');
        let report = '';

        for (const item of entry.verifications) {
            if (item.provider === model.provider && item.model === model.model) {
                report = [t(item.bPassed ? 'advPassed' : 'advFailed'), item.actualModel, item.message].filter(Boolean).join(' · ');
            }
        }

        return <section key={JSON.stringify(choice)}>
            <strong>{label}</strong>
            {model.bCodeBuddyAcp && <p>{t('wbBuddyInfo')}</p>}
            <Confirm t={t} label={t('advVerify')} detail={`${label}\n${t('advCharge')}`}
                run={this.operate.bind(this, 'verify', { choice })} />
            {report && <p>{report}</p>}
        </section>;
    }

    private template(event: React.ChangeEvent<HTMLSelectElement>): void {

        const { draft, overview } = this.state;

        if (draft && overview) {
            for (const item of overview.templates) {
                if (item.key === event.currentTarget.value) {
                    const { id, revision, executable } = draft;
                    const name = draft.name || item.name;
                    const models = draft.models.length ? draft.models : item.config.models;
                    this.edit({ ...item.config, id, revision, executable, name, models });
                    break;
                }
            }
        }
    }

    private changeField(event: React.ChangeEvent<HTMLElement>): void {

        const { draft } = this.state;
        const field = event.currentTarget;

        if (draft) {
            if (field instanceof HTMLTextAreaElement) {
                this.edit({ ...draft, [field.name]: readLines(field.value) });
            } else if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) {
                this.edit({ ...draft, [field.name]: field.value });
            }
        }
    }

    private changeModel(index: number, event: React.ChangeEvent<HTMLInputElement>): void {

        const { draft } = this.state;

        if (draft) {
            const { name, value } = event.currentTarget;
            const models = [...draft.models];
            models[index] = { ...models[index], [name]: value };
            this.edit({ ...draft, models });
        }
    }

    private resizeModels(index: number): void {

        const { draft } = this.state;

        if (draft) {
            const models = [...draft.models];

            if (index < 0) {
                models.push({ provider: '', model: '' });
            } else {
                models.splice(index, 1);
            }

            this.edit({ ...draft, models });
        }
    }

    private editor(config: CliConfig, overview: CliOverview): React.ReactElement {

        const { t } = this.props;
        const change = this.changeField.bind(this);
        const templates = [];
        const formats = [];
        const models = [];
        const bAutomatic = config.template === 'dsh' && config.format === 'dsh';

        for (const item of overview.templates) {
            templates.push(<option key={item.key} value={item.key}>{item.key === 'custom' ? t('advCustom') : item.name}</option>);
        }

        for (const format of ['text', 'json', 'codex', 'claude', 'gemini']) {
            formats.push(<option key={format}>{format}</option>);
        }

        for (const [index, model] of config.models.entries()) {
            const update = this.changeModel.bind(this, index);

            models.push(<div key={index} className="awb-grid">
                <label>{t('advAlias')}<input name="agentName" value={model.agentName ?? ''} onChange={update} /></label>
                <label>{t('advProvider')}<input name="provider" readOnly={bAutomatic} value={model.provider} onChange={update} /></label>
                <label>{t('advModel')}<input name="model" readOnly={bAutomatic} value={model.model} onChange={update} /></label>
                {!bAutomatic && <button type="button" onClick={this.resizeModels.bind(this, index)}>{t('advRemove')}</button>}
            </div>);
        }

        return <>
            {!bAutomatic && <Suggestion {...this.props} draft={config} entries={overview.entries}
                apply={this.edit.bind(this)} />}
            {!bAutomatic && <label>{t('advPreset')}
                <select value={config.template} onChange={this.template.bind(this)}>{templates}</select></label>}
            <label>{t('advName')}<input name="name" maxLength={120} value={config.name} onChange={change} /></label>
            <label>{t('advExecutable')}<input name="executable" value={config.executable} onChange={change} /></label>
            {!bAutomatic && <>
                <label>{t('advFormat')}<select name="format" value={config.format} onChange={change}>{formats}</select></label>
                <p>{t('advArgs')} · {t('advTokens')}</p>
                <div className="awb-grid">
                    <label>{t('advVersion')}<textarea name="versionArgs" value={config.versionArgs.join('\n')} onChange={change} /></label>
                    <label>{t('advHelp')}<textarea name="helpArgs" value={config.helpArgs.join('\n')} onChange={change} /></label>
                    <label>{t('advRun')}<textarea name="runArgs" rows={5} value={config.runArgs.join('\n')} onChange={change} /></label>
                    <label>{t('advResume')}<textarea name="resumeArgs" rows={5} value={config.resumeArgs.join('\n')} onChange={change} /></label>
                </div>
            </>}
            {bAutomatic && <p>{t('advAutomatic')}</p>}
            {models}
            {!bAutomatic && <button type="button" onClick={this.resizeModels.bind(this, -1)}>{t('advAppend')}</button>}
            <button type="button" onClick={this.edit.bind(this, undefined)}>{t('advCancel')}</button>
            <Confirm key={JSON.stringify(config)} t={t} label={t('advSave')}
                detail={`${config.name}\n${config.executable}\n${t('advTrust')}`} run={this.operate.bind(this, 'save', config)} />
        </>;
    }
}

export class SettingsPanel extends React.Component<PanelProps> {
    public state = { bLoaded: false };

    public render(): React.ReactElement {

        return <details className="awb-advanced" onToggle={this.open.bind(this)}>
            <summary>{this.props.t('advSettings')}</summary>
            {this.state.bLoaded && <Configuration {...this.props} />}
        </details>;
    }

    private open(event: React.SyntheticEvent<HTMLDetailsElement>): void {

        if (event.currentTarget.open) {
            this.setState({ bLoaded: true });
        }
    }
}
