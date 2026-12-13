import { Component, type ChangeEvent, type ReactElement } from 'react';
import type { CliChoice } from '../shared/cli';
import { commandLabel, presetProfile, type ProfileInfo, type ProjectCommand, type ProjectProfile } from '../shared/project';
import { analyzeProfile, errorText, loadProfile, saveProfile, type LaunchOptions } from './api';

interface CheckProps {
    directory: string;

    author: CliChoice;

    bChoosing: boolean;

    onEdit: (bEditing: boolean) => void;
}

interface CheckState {
    info?: ProfileInfo;

    draft?: ProjectProfile;

    rationale: string;

    error: string;

    busy: string;

    bBuild: boolean;

    bTest: boolean;

    repairLimit: number;
}

const presets = ['unreal', 'unity', 'npm', 'cmake', 'dotnet', 'custom'];

function presetOption(id: string): ReactElement {

    return <option key={id} value={id}>{presetProfile(id).name}</option>;
}

function limitOption(_: unknown, index: number): ReactElement {

    return <option key={index} value={index}>{index ? index + ' 轮' : '关闭'}</option>;
}

export function stepLabel(command: ProjectCommand): string {

    return commandLabel(command) + ' · ' + command.cwd + ' · ' + command.minutes + ' 分钟';
}

export class ProjectChecks extends Component<CheckProps, CheckState> {
    private timer = 0;

    private attempt = 0;

    public state: CheckState = {
        error: '', busy: '读取本地配置…', rationale: '', bBuild: false, bTest: false, repairLimit: 3
    };

    public componentDidMount(): void {

        this.timer = window.setTimeout(this.load.bind(this), 250);
    }

    public componentWillUnmount(): void {

        window.clearTimeout(this.timer);
        this.attempt++;
    }

    public options(): LaunchOptions {

        const { bBuild, bTest, repairLimit, info } = this.state;
        const options: LaunchOptions = { directory: this.props.directory, bBuild, bTest };

        if (    bBuild
            ||  bTest) {
            options.repairLimit = repairLimit;

            if (info) {
                if (info.profile) {
                    options.profileRevision = info.revision;
                }
            }
        }

        return options;
    }

    private async load(): Promise<void> {

        const attempt = ++this.attempt;
        this.setState({ busy: '读取本地配置…', error: '' });

        try {
            const info = await loadProfile(this.props.directory);

            if (attempt === this.attempt) {
                this.setState({ info, busy: '' });
            }
        } catch (error) {
            if (attempt === this.attempt) {
                this.setState({ busy: '', error: errorText(error) });
            }
        }
    }

    private edit(info: ProfileInfo): void {

        const draft = info.profile ?? presetProfile(info.preset);
        this.props.onEdit(true);
        this.setState({ draft, bBuild: false, bTest: false, rationale: '', error: '' });
    }

    private cancel(): void {

        this.attempt++;
        this.props.onEdit(false);
        this.setState({ draft: undefined, busy: '', rationale: '', error: '' });
    }

    private async recommend(): Promise<void> {

        const attempt = ++this.attempt;
        const { directory, author } = this.props;
        this.setState({ busy: '主办模型正在分析…', error: '' });

        try {
            const result = await analyzeProfile(directory, author);

            if (attempt === this.attempt) {
                this.setState({ draft: result.profile, rationale: result.rationale, busy: '' });
            }
        } catch (error) {
            if (attempt === this.attempt) {
                this.setState({ busy: '', error: errorText(error) });
            }
        }
    }

    private async save(draft: ProjectProfile, revision: string): Promise<void> {

        const attempt = ++this.attempt;
        this.setState({ busy: '保存配置…', error: '' });

        try {
            const info = await saveProfile(this.props.directory, draft, revision);

            if (attempt === this.attempt) {
                this.setState({ info });
                this.cancel();
            }
        } catch (error) {
            if (attempt === this.attempt) {
                this.setState({ busy: '', error: errorText(error) });
            }
        }
    }

    private template(event: ChangeEvent<HTMLSelectElement>): void {

        this.setState({ draft: presetProfile(event.target.value), rationale: '', error: '' });
    }

    private rename(draft: ProjectProfile, event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ draft: { ...draft, name: event.target.value } });
    }

    private toggle(draft: ProjectProfile, key: string, event: ChangeEvent<HTMLInputElement>): void {

        const command = event.target.checked ? { file: '', args: [], cwd: '.', minutes: 30 } : undefined;
        this.setState({ draft: { ...draft, [key]: command } });
    }

    private change(draft: ProjectProfile, key: string, step: ProjectCommand, event: ChangeEvent): void {

        const field = event.target;
        let command = step;

        if (field instanceof HTMLTextAreaElement) {
            command = { ...step, args: field.value ? field.value.split('\n') : [] };
        } else if (field instanceof HTMLInputElement) {
            const value = field.name === 'minutes' ? Number(field.value) : field.value;
            command = { ...step, [field.name]: value };
        }

        this.setState({ draft: { ...draft, [key]: command } });
    }

    private step(draft: ProjectProfile, key: string, label: string, command?: ProjectCommand): ReactElement {

        let fields = <></>;

        if (command) {
            const change = this.change.bind(this, draft, key, command);
            fields = <>
                <label>程序或脚本路径<input name="file" value={command.file} onChange={change} /></label>
                <label>参数（每行一个，含空格也无需加引号）
                    <textarea rows={4} value={command.args.join('\n')} onChange={change} />
                </label>
                <div className="step-row">
                    <label>工作目录（相对项目）<input name="cwd" value={command.cwd} onChange={change} /></label>
                    <label>超时（分钟）<input type="number" name="minutes" value={command.minutes || ''}
                        onChange={change} /></label>
                </div>
                <p>{commandLabel(command)}</p>
            </>;
        }

        return <fieldset>
            <legend><label><input type="checkbox" checked={Boolean(command)}
                onChange={this.toggle.bind(this, draft, key)} />配置{label}</label></legend>
            {fields}
        </fieldset>;
    }

    private editor(info: ProfileInfo, draft: ProjectProfile): ReactElement {

        const { busy, rationale } = this.state;

        return <>
            <fieldset disabled={Boolean(busy)}>
                <label>使用模板替换草稿
                    <select value="" onChange={this.template.bind(this)}>
                        <option disabled value="">选择模板…</option>{presets.map(presetOption)}
                    </select>
                </label>
                <p>只读分析会把工程文件名、引擎版本和构建线索发给主办模型，可能计费。推荐会替换当前草稿，保存前可以修改。</p>
                <button type="button" className="secondary" onClick={this.recommend.bind(this)}>让主办模型推荐配置</button>
                {rationale && <p className="target">{rationale}</p>}
                <label>配置名称<input value={draft.name} onChange={this.rename.bind(this, draft)} /></label>
                {this.step(draft, 'build', '构建', draft.build)}
                {this.step(draft, 'test', '测试', draft.test)}
                <p>请核对程序路径、参数和脚本。项目内的入口可写成 ./Build/BuildEditor.bat。请勿填写密钥。保存后仍需勾选才能运行。</p>
                <button type="button" className="primary" onClick={this.save.bind(this, draft, info.revision)}>确认保存配置</button>
            </fieldset>
            <button type="button" className="secondary" disabled={busy === '保存配置…'}
                onClick={this.cancel.bind(this)}>放弃草稿</button>
        </>;
    }

    private selectCheck(event: ChangeEvent<HTMLInputElement>): void {

        if (event.target.name === 'build') {
            this.setState({ bBuild: event.target.checked });
        } else {
            this.setState({ bTest: event.target.checked });
        }
    }

    private limit(event: ChangeEvent<HTMLSelectElement>): void {

        this.setState({ repairLimit: Number(event.target.value) });
    }

    private checks(info: ProfileInfo): ReactElement {

        const { bBuild, bTest, repairLimit } = this.state;
        let profile = info.profile;
        let heading = '尚未保存配置 · ' + presetProfile(info.preset).name;

        if (profile) {
            heading = '已保存 · ' + profile.name;
        } else if (info.preset === 'npm') {
            profile = presetProfile('npm');
        }

        return <>
            <div className="profile-summary">
                <strong>{heading}</strong>
                <button type="button" className="secondary" onClick={this.edit.bind(this, info)}>配置构建与测试</button>
            </div>
            {info.bChanged && <p className="target">项目脚本已变化。请检查脚本并重新确认保存，才能勾选构建或测试。</p>}
            {profile && <div className="scripts">
                {profile.build && <label><input type="checkbox" name="build" checked={bBuild} disabled={info.bChanged}
                    onChange={this.selectCheck.bind(this)} />构建 · {stepLabel(profile.build)}</label>}
                {profile.test && <label><input type="checkbox" name="test" checked={bTest} disabled={info.bChanged}
                    onChange={this.selectCheck.bind(this)} />测试 · {stepLabel(profile.test)}</label>}
            </div>}
            {(bBuild || bTest) && <>
                <label>自动修复上限
                    <select value={repairLimit} onChange={this.limit.bind(this)}>{Array.from({ length: 11 }, limitOption)}</select>
                </label>
                {repairLimit > 0 && <p className="target">失败后会将脱敏日志交给模型修复和复审，通过后写入并重新检查，可能额外计费。</p>}
            </>}
        </>;
    }

    public render(): ReactElement {

        const { info, draft, busy, error } = this.state;
        let content = <></>;

        if (info) {
            if (draft) {
                content = this.editor(info, draft);
            } else {
                content = this.checks(info);
            }
        }

        return <fieldset className="project-checks" disabled={this.props.bChoosing}>
            {content}
            {busy && <p role="status">{busy}</p>}
            {error && <p role="alert" className="target">{error}</p>}
            {!draft && error && <button type="button" className="secondary" onClick={this.load.bind(this)}>重新读取配置</button>}
        </fieldset>;
    }
}
