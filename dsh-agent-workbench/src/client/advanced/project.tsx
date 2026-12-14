import React from 'react';
import { commandLabel, presetProfile, type ProfileInfo, type ProjectProfile, type ProjectCommand, type ProjectRecommendation } from '@workbench/project';
import type { CliChoice } from '@workbench/cli';
import type { LaunchOptions, WorkbenchProps } from '../api';
import { Confirm, errorMessage, readLines } from './common';

interface ProjectProps extends WorkbenchProps {
    options: LaunchOptions;

    author?: CliChoice;

    onChange(options: LaunchOptions): void;
}

interface ProjectState {
    info?: ProfileInfo;

    draft?: ProjectProfile;

    rationale?: string;

    bBusy: boolean;

    error: string;
}

class Checks extends React.Component<ProjectProps, ProjectState> {
    public state: ProjectState = { bBusy: false, error: '' };

    private bMounted = false;

    public componentDidMount(): void {

        this.bMounted = true;
        void this.requestProfile();
    }

    public componentWillUnmount(): void {

        this.bMounted = false;
    }

    public render(): React.ReactElement {

        const { t } = this.props;
        const { bBusy, info, error, draft } = this.state;
        let controls = <></>;

        if (draft) {
            controls = this.editor(draft);
        } else if (info) {
            controls = this.checks(info);
        }

        return <fieldset disabled={bBusy}>
            {controls}
            {bBusy && <p role="status">{t('advBusy')}</p>}
            {error && <p role="alert">{error}</p>}
            {!draft && <button type="button" onClick={this.reload.bind(this)}>{t('advReload')}</button>}
        </fieldset>;
    }

    private reload(): void {

        this.resetChecks();
        void this.requestProfile();
    }

    private async requestProfile(profile?: ProjectProfile): Promise<void> {

        const { api, options } = this.props;
        const directory = options.directory.trim();
        const { info } = this.state;

        this.setState({ bBusy: true, error: '' });

        try {
            let next: ProfileInfo;

            if (profile && info) {
                next = await api.request<ProfileInfo>('/api/project/save', 'POST', {
                    directory, profile, expectedRevision: info.revision, confirmed: true,
                });
            } else {
                next = await api.request<ProfileInfo>('/api/project/profile', 'POST', { directory });
            }

            if (this.bMounted) {
                this.setState({ info: next, draft: undefined });

                if (options.bBuild || options.bTest) {
                    if (next.bChanged) {
                        this.resetChecks();
                    } else if (next.profile && next.revision !== options.profileRevision) {
                        this.resetChecks();
                    }
                }
            }
        } catch (error) {
            if (this.bMounted) {
                this.setState({ error: errorMessage(error) });
                this.resetChecks();
            }
        } finally {
            if (this.bMounted) {
                this.setState({ bBusy: false });
            }
        }
    }

    private resetChecks(): void {

        this.props.onChange({ directory: this.props.options.directory, bBuild: false, bTest: false });
    }

    private edit(profile?: ProjectProfile): void {

        this.resetChecks();
        this.setState({ draft: profile, error: '', rationale: '' });
    }

    private async recommend(author: CliChoice): Promise<void> {

        const { api, options } = this.props;
        this.setState({ bBusy: true, error: '' });

        try {
            const result = await api.request<ProjectRecommendation>('/api/project/analyze', 'POST', {
                directory: options.directory.trim(), choices: [author], confirmed: true,
            });

            if (this.bMounted) {
                this.setState({ draft: result.profile, rationale: result.rationale });
            }
        } catch (error) {
            if (this.bMounted) {
                this.setState({ error: errorMessage(error) });
            }
        } finally {
            if (this.bMounted) {
                this.setState({ bBusy: false });
            }
        }
    }

    private selectPreset(event: React.ChangeEvent<HTMLSelectElement>): void {

        this.setState({ draft: presetProfile(event.currentTarget.value), rationale: '' });
    }

    private rename(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ draft: { ...this.state.draft, name: event.currentTarget.value } });
    }

    private updateCommand(step: keyof Omit<ProjectProfile, 'name'>, event: React.ChangeEvent<HTMLInputElement>): void {

        const { draft } = this.state;
        const field = event.currentTarget;

        if (draft) {
            const next = { ...draft };
            const command = draft[step];

            if (field.type === 'checkbox') {
                if (field.checked) {
                    next[step] = { file: '', cwd: '.', args: [], minutes: 30 };
                } else {
                    delete next[step];
                }
            } else if (command) {
                if (field.name === 'minutes') {
                    next[step] = { ...command, minutes: Number(field.value) };
                } else {
                    next[step] = { ...command, [field.name]: field.value };
                }
            }

            this.setState({ draft: next });
        }
    }

    private updateArguments(step: string, command: ProjectCommand, event: React.ChangeEvent<HTMLTextAreaElement>): void {

        const { draft } = this.state;

        if (draft) {
            const args = readLines(event.currentTarget.value);
            this.setState({ draft: { ...draft, [step]: { ...command, args } } });
        }
    }

    private commandEditor(step: keyof Omit<ProjectProfile, 'name'>, command?: ProjectCommand): React.ReactElement {

        const { t } = this.props;
        const change = this.updateCommand.bind(this, step);

        return <div>
            <label><input type="checkbox" checked={Boolean(command)} onChange={change} /> {t(`adv${step}`)}</label>
            {command && <>
                <label>{t('advFile')}<input name="file" value={command.file} onChange={change} /></label>
                <label>{t('advArgs')}<textarea rows={3} value={command.args.join('\n')}
                    onChange={this.updateArguments.bind(this, step, command)} /></label>
                <div className="awb-grid">
                    <label>{t('advCwd')}<input name="cwd" value={command.cwd} onChange={change} /></label>
                    <label>{t('advMinutes')}<input name="minutes" type="number" min={1} max={1440}
                        value={command.minutes || ''} onChange={change} /></label>
                </div>
            </>}
        </div>;
    }

    private editor(draft: ProjectProfile): React.ReactElement {

        const { t, options, author } = this.props;
        const items = [];

        for (const preset of ['npm', 'unreal', 'unity', 'cmake', 'dotnet', 'custom']) {
            const profile = presetProfile(preset);
            items.push(<option key={preset} value={preset}>{preset === 'custom' ? t('advCustom') : profile.name}</option>);
        }

        return <>
            <label>{t('advPreset')}<select value="" onChange={this.selectPreset.bind(this)}>
                <option value="" disabled>{t('advChoose')}</option>{items}
            </select></label>
            {author && <Confirm key={JSON.stringify([author, draft])} t={t} label={t('advAnalyze')}
                detail={`${author.provider} · ${author.model}\n${options.directory}\n${t('advAnalyzeWarning')}`}
                run={this.recommend.bind(this, author)} />}
            {this.state.rationale && <p>{this.state.rationale}</p>}
            <label>{t('advName')}<input value={draft.name} maxLength={120} onChange={this.rename.bind(this)} /></label>
            {this.commandEditor('build', draft.build)}
            {this.commandEditor('test', draft.test)}
            <button type="button" onClick={this.edit.bind(this, undefined)}>{t('advCancel')}</button>
            <Confirm key={JSON.stringify(draft)} t={t} label={t('advSave')}
                detail={`${options.directory}\n${t('advTrust')}`} run={this.requestProfile.bind(this, draft)} />
        </>;
    }

    private toggleCheck(event: React.ChangeEvent<HTMLInputElement>): void {

        const { options, onChange } = this.props;
        const { info } = this.state;
        const next = { ...options, [event.currentTarget.name]: event.currentTarget.checked };

        if (next.bBuild || next.bTest) {
            next.repairLimit = options.repairLimit ?? 3;

            if (info) {
                if (info.profile) {
                    next.profileRevision = info.revision;
                }
            }

            onChange(next);
        } else {
            this.resetChecks();
        }
    }

    private changeLimit(event: React.ChangeEvent<HTMLSelectElement>): void {

        this.props.onChange({ ...this.props.options, repairLimit: Number(event.currentTarget.value) });
    }

    private checks(info: ProfileInfo): React.ReactElement {

        const { t, options } = this.props;
        const { bBuild, bTest, repairLimit = 3 } = options;
        const profile = info.profile ?? presetProfile(info.preset);
        const limits = [];

        for (let limit = 0; limit <= 10; limit += 1) {
            limits.push(<option key={limit}>{limit}</option>);
        }

        const bAvailable = Boolean(info.profile) || info.preset === 'npm';
        const change = this.toggleCheck.bind(this);

        return <>
            <strong>{profile.name}</strong>
            {info.bChanged && <p role="alert">{t('advChanged')}</p>}
            {!info.profile && <p>{t('advUnsaved')}</p>}
            {bAvailable && <fieldset disabled={info.bChanged}>
                {profile.build && <label><input type="checkbox" name="bBuild" checked={bBuild} onChange={change} />
                    {t('advbuild')} · {commandLabel(profile.build)} · {profile.build.cwd} · {profile.build.minutes} min</label>}
                {profile.test && <label><input type="checkbox" name="bTest" checked={bTest} onChange={change} />
                    {t('advtest')} · {commandLabel(profile.test)} · {profile.test.cwd} · {profile.test.minutes} min</label>}
                {(bBuild || bTest) && <>
                    <label>{t('advLimit')}<select value={repairLimit} onChange={this.changeLimit.bind(this)}>{limits}</select></label>
                    {repairLimit > 0 && <p>{t('advRepair')}</p>}
                </>}
            </fieldset>}
            <button type="button" onClick={this.edit.bind(this, profile)}>{t('advEdit')}</button>
        </>;
    }
}

export class ProjectOptions extends React.Component<ProjectProps> {
    public state = { bLoaded: false };

    public render(): React.ReactElement {

        const { t, options } = this.props;
        const directory = options.directory.trim();

        return <details className="awb-advanced" onToggle={this.open.bind(this)}>
            <summary>{t('advProject')}</summary>
            {!directory && <p>{t('advDirectory')}</p>}
            {directory && this.state.bLoaded && <Checks key={directory} {...this.props} />}
        </details>;
    }

    private open(event: React.SyntheticEvent<HTMLDetailsElement>): void {

        if (event.currentTarget.open) {
            this.setState({ bLoaded: true });
        }
    }
}
