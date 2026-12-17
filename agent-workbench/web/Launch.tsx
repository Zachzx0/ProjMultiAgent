import { Component, createRef, type ChangeEvent, type KeyboardEvent, type ReactElement } from 'react';
import { FolderOpen, Play } from 'lucide-react';
import type { ReviewModes } from '../shared/contracts';
import { taskReviewModes } from '../shared/reviews';
import { TaskReviewSettings } from '../shared/ReviewSettings';
import { roleName } from '../shared/agents';
import {
    chooseModel, describeAgent, describeOptions, taskOptions,
    type CliBinding, type CliChoice, type CliOptions, type CliOverview
} from '../shared/cli';
import { ProjectChecks } from './ProjectChecks';
import { ModelReminders } from './ModelReminders';
import { chooseDirectory, errorText, executionEnabled, loadSettings, request, type LaunchOptions } from './api';
import './execution.css';

interface LaunchProps {
    choices?: CliChoice[];

    bindings?: CliBinding[];

    label: string;

    bDisabled: boolean;

    launch: (options: LaunchOptions) => Promise<void>;
}

async function destinations(props: LaunchProps): Promise<string[]> {

    const names: string[] = [];

    if (props.bindings) {
        for (const binding of props.bindings) {
            names.push(describeAgent(binding.config, binding.verification) + describeOptions(binding));
        }
    } else if (props.choices) {
        const overview = await request<CliOverview>('/api/cli', { cache: 'no-store' });

        for (const choice of props.choices) {
            for (const { config } of overview.entries) {
                if (config.id === choice.id) {
                    if (config.revision === choice.revision) {
                        names.push(describeAgent(config, choice) + describeOptions(choice));
                    }

                    break;
                }
            }
        }

        if (names.length !== props.choices.length) {
            throw new Error('CLI 配置已变更，请关闭确认框并重新选择模型。');
        }
    }

    return names;
}

function modelRole(members: CliOptions[], name: string, index: number): ReactElement {

    const role = roleName(index, members[index]);

    return <li key={index}><strong>{role}</strong> {name}</li>;
}

export class Launch extends Component<LaunchProps> {
    private readonly checks = createRef<ProjectChecks>();

    private readonly dialog = createRef<HTMLDialogElement>();

    private attempt = 0;

    public state = {
        names: [] as string[], directory: '', bChoosing: false, bEnabled: false, error: '',
        bEditing: false, modes: {} as ReviewModes
    };

    private async checkService(): Promise<void> {

        const attempt = ++this.attempt;
        this.setState({ names: [], bEnabled: false, error: '', bEditing: false });

        try {
            const bEnabled = await executionEnabled();

            if (!bEnabled) {
                throw new Error('当前服务不支持执行。请在系统托盘停止服务，重新打开工作台后再试。');
            }

            const names = await destinations(this.props);
            const modes = await loadSettings();

            if (attempt === this.attempt) {
                this.setState({ names, bEnabled, modes, error: '' });
            }
        } catch (error) {
            if (attempt === this.attempt) {
                this.setState({ error: errorText(error) });
            }
        }
    }

    private open(event: React.MouseEvent<HTMLButtonElement>): void {

        const { form } = event.currentTarget;
        const dialog = this.dialog.current;
        let bValid = true;

        if (form) {
            bValid = form.reportValidity();
        }

        if (bValid) {
            if (dialog) {
                void this.checkService();
                dialog.showModal();
            }
        }
    }

    private invalidate(): void {

        this.attempt++;
        this.setState({ bChoosing: false, bEnabled: false });
    }

    private close(): void {

        const dialog = this.dialog.current;

        if (dialog) {
            this.invalidate();
            dialog.close();
        }
    }

    private changeReviewModes(modes: ReviewModes): void {

        this.setState({ modes });
    }

    private submit(): void {

        if (this.state.bEnabled) {
            const directory = this.state.directory.trim();
            const checks = this.checks.current;
            let options: LaunchOptions = { directory, bBuild: false, bTest: false };

            if (checks) {
                options = checks.options();
            }

            this.close();
            void this.props.launch({ ...options, ...taskReviewModes(this.state.modes, directory) });
        }
    }

    private preventSave(event: KeyboardEvent): void {

        event.stopPropagation();

        if (event.key === 'Enter') {
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
            } else if (event.target instanceof HTMLInputElement) {
                event.preventDefault();
            }
        }
    }

    private change(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ directory: event.target.value, error: '' });
    }

    private edit(bEditing: boolean): void {

        this.setState({ bEditing });
    }

    private author(): CliChoice {

        const { bindings, choices = [] } = this.props;
        let author = choices[0];

        if (bindings) {
            const binding = bindings[0];
            author = { ...chooseModel(binding.config, binding.verification), ...taskOptions(binding) };
        }

        return author;
    }

    private async browse(): Promise<void> {

        const attempt = this.attempt;
        this.setState({ bChoosing: true, error: '' });

        try {
            const { directory } = await chooseDirectory();

            if (attempt === this.attempt) {
                if (directory) {
                    this.setState({ directory });
                }
            }
        } catch (error) {
            if (attempt === this.attempt) {
                this.setState({ error: errorText(error) });
            }
        } finally {
            if (attempt === this.attempt) {
                this.setState({ bChoosing: false });
            }
        }
    }

    public render(): ReactElement {

        const { choices, bindings, label } = this.props;
        const members = bindings ?? choices ?? [];
        let executors = 0;

        for (const member of members.slice(1)) {
            if (member.bExecutor) {
                executors += 1;
            }
        }

        const reviewers = members.length - executors - 1;
        const { names, modes } = this.state;
        const labels = { plan: '方案复审', result: '成果复审', code: '代码复审' };
        const { directory, bChoosing, bEnabled, error } = this.state;
        let bChecking = !bEnabled;

        if (bChecking) {
            bChecking = !error;
        }

        let bUnavailable = !bEnabled;

        if (!bUnavailable) {
            bUnavailable = bChoosing;
        }

        if (!bUnavailable) {
            bUnavailable = this.state.bEditing;
        }

        let bDisabled = this.props.bDisabled;

        if (!bDisabled) {
            bDisabled = members.length === 0;
        }

        let bConfirmDisabled = bDisabled;

        if (!bConfirmDisabled) {
            bConfirmDisabled = bUnavailable;
        }

        return <>
            <button type="button" className="primary" disabled={bDisabled} onClick={this.open.bind(this)}>
                <Play size={15} />{label}
            </button>
            <dialog ref={this.dialog} className="launch" aria-labelledby="launch-title"
                onCancel={this.invalidate.bind(this)} onKeyDown={this.preventSave.bind(this)}>
                <h2 id="launch-title">确认执行范围</h2>
                <ModelReminders />
                {bChecking && <p role="status">正在检查本地服务…</p>}
                <ol>{names.map(modelRole.bind(null, members))}</ol>
                {executors === 0 && <p>主 Agent 兼任执行。</p>}
                {executors > 0 && <p>主 Agent 负责分工并整合执行成果。</p>}
                {reviewers === 0 && <p>主 Agent 将另开独立会话自审。</p>}
                {reviewers > 1 && <p>多位复审者会自动并行复审。</p>}
                <p>需求和相关项目内容会发送给以上模型，多轮调用可能消耗额度。</p>
                <label htmlFor="directory">项目目录</label>
                <div className="directory">
                    <input id="directory" value={directory} placeholder="本机绝对路径（可选）" disabled={bUnavailable}
                        onChange={this.change.bind(this)} />
                    <button type="button" className="secondary" disabled={bUnavailable} onClick={this.browse.bind(this)}>
                        <FolderOpen size={15} />选择目录
                    </button>
                </div>
                <p>留空仅在会话中交付。指定目录即允许读取项目，并在代码复审通过或人工采纳后修改文件。</p>
                {directory.trim() && <section>
                    <p className="target">将写入 {directory.trim()}</p>
                    <p>最多 256 项改动，单个 UTF-8 文件上限 8 MiB。删除或重命名文件必须人工采纳。</p>
                    <p>仅对可信项目和代码勾选。写入后会按配置运行所选命令，失败时仍保留已写入的文件。</p>
                    {bEnabled && <ProjectChecks key={directory.trim()} ref={this.checks} directory={directory.trim()}
                        bChoosing={bChoosing} author={this.author()} onEdit={this.edit.bind(this)} />}
                </section>}
                {bEnabled && <>
                    <TaskReviewSettings modes={modes} directory={directory.trim()} labels={labels}
                        title="持续模式（仅本次任务）" onChange={this.changeReviewModes.bind(this)} />
                    <p>勾选后，有修改意见就持续修订和复审，直至通过。可随时中断，可能产生额外费用。</p>
                </>}
                {error && <div role="alert" className="error">{error}</div>}
                <footer className="actions">
                    <button type="button" className="secondary" onClick={this.close.bind(this)}>取消</button>
                    <button type="button" className="primary" disabled={bConfirmDisabled}
                        onClick={this.submit.bind(this)}>确认执行</button>
                </footer>
            </dialog>
        </>;
    }
}
