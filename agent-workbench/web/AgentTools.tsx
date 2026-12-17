import { Component, createRef, type ChangeEvent, type ReactElement, type SyntheticEvent } from 'react';
import type { CliOverview } from '../shared/cli';
import type { TaskSnapshot } from '../shared/contracts';
import { changeAgentRole, contactAgent, errorText, request } from './api';
import { ModelReminders } from './ModelReminders';
import { findTarget, membersOf, modelsOf, parseCommand, type Command, type Target } from './AgentCommand';
import { canChangeRole, executorMembers, reviewerMembers, roleName } from '../shared/agents';

interface Props {
    task: TaskSnapshot;

    text: string;

    bBusy: boolean;

    bEditable: boolean;

    onMention: (text: string) => void;

    onSaved: (task: TaskSnapshot, bClear: boolean) => void;
}

function canChat(task: TaskSnapshot): boolean {

    const phases = ['ready', 'running', 'execution_failed', 'execution_interrupted', 'awaiting_review', 'completed'];
    let bAvailable = phases.includes(task.status ?? '');

    if (bAvailable) {
        const bindings = task.bindings ?? [];
        bAvailable = bindings.length > 0;

        for (const item of bindings) {
            if (!item.verification.bPassed) {
                bAvailable = false;
            }
        }
    }

    return bAvailable;
}

function option(item: Target, index: number): ReactElement {

    return <option key={index} value={index}>{item.label}</option>;
}

function roleOption(item: Target, index: number): ReactElement {

    return <option key={index} value={index} disabled={index === 0}>
        {item.label}{index === 0 && '（角色固定）'}
    </option>;
}

function roleNotice(task: TaskSnapshot, member: number): string {

    const team = task.bindings ?? [];
    const stage = task.execution ? task.execution.stage : '';
    let message = '主 Agent 角色固定。修改仅对当前任务生效，保留模型和参数。';

    if (member > 0) {
        if (team[member].bExecutor) {
            if (executorMembers(team).length === 1) {
                message += '切换后主 Agent 兼任执行。';
            }
        } else if (reviewerMembers(team).length === 1) {
            message += '切换后主 Agent 将另开独立会话自审。';
        }
    }

    if (stage === 'plan_review') {
        message += '方案将按新分工复审。';
    } else if (    stage === 'code'
               ||  stage === 'code_review') {
        message += '主 Agent 将重新分工，执行成果需重新复审。';
    }

    if (task.status === 'running') {
        message += '相关调用可能中止，重新执行可能产生费用。';
    } else if (task.status !== 'ready') {
        message += '任务保持暂停，需手动继续。';
    }

    return message;
}

function notice(action: string, member: number, task: TaskSnapshot): string {

    const team = task.bindings ?? [];
    const bExecutor = executorMembers(team).includes(member);
    let message = '将消息和任务上下文发送给所选模型，可能产生费用。独立对话只回复，不改变任务流程。';

    if (action !== 'chat') {
        message = '仅影响本任务。可能中止相关调用，暂停的任务需手动继续。验证与执行可能产生费用，执行时会向模型发送任务内容。';

        if (action === 'replace') {
            message += '新模型保留原角色，通过验证后以默认参数开启独立会话。';

            if (member === 0) {
                message += '原主办会话将清除。';
            }
        } else if (action === 'instruct') {
            message += '指令会交给所选成员并保留在本任务中。';

            if (member === 0) {
                message += '复审期间，主办将修订当前候选并交全组重审。';
            } else if (!bExecutor) {
                message += '复审期间只让该成员重审。尚未进入复审时，该成员将在下次复审时收到指令。';
            }
        } else if (action === 'remove') {
            if (member === 0) {
                message = '取消主 Agent 将中断本任务。要继续使用其他模型，请选择替换。';
            } else if (bExecutor) {
                if (executorMembers(team).length === 1) {
                    message += '移除最后一名执行成员后，主 Agent 将兼任执行。';
                }
            } else if (reviewerMembers(team).length === 1) {
                message += '移除最后一名复审后，将由主模型使用独立会话自审。';
            }
        }

        if (bExecutor) {
            message += '执行或成果复审期间调整执行成员，主 Agent 将重新分工。';
        }
    }

    return message;
}

const labels: Record<string, string> = {
    chat: '发送', instruct: '下达', replace: '替换', remove: '移除', role: '修改角色'
};

export class AgentTools extends Component<Props> {
    private readonly dialog = createRef<HTMLDialogElement>();

    private generation = 0;

    public state = {
        bInstruct: false, bSaving: false, bLoading: false, error: '', loadError: '',
        command: { action: '', member: -1, text: '', model: '' }, snapshot: this.props.task,
        models: [] as Target[], selected: -1
    };

    public componentDidUpdate(previous: Props): void {

        if (this.state.bInstruct) {
            if (previous.text !== this.props.text) {
                if (!/^[@＠]/.test(this.props.text.trimStart())) {
                    this.setState({ bInstruct: false });
                }
            }
        }
    }

    public preview(): void {

        const { task, text } = this.props;
        const command = parseCommand(membersOf(task), text, this.state.bInstruct);
        this.open(command);
    }

    private manage(): void {

        const action = canChangeRole(this.props.task) ? 'role' : 'replace';
        this.open({ member: -1, action, text: '', model: '' });
    }

    private open(command: Command): void {

        const snapshot = this.props.task;
        const bLoading = command.action === 'replace';
        this.setState({ command, snapshot, selected: -1, models: [], bLoading, error: '', loadError: '' });
        const dialog = this.dialog.current;

        if (dialog) {
            dialog.showModal();
        }

        if (bLoading) {
            this.generation += 1;
            void this.load(command.model, this.generation);
        }
    }

    private async load(model: string, generation: number): Promise<void> {

        try {
            const overview = await request<CliOverview>('/api/cli', { cache: 'no-store' });
            const models = modelsOf(overview);

            if (generation === this.generation) {
                this.setState({ models, selected: findTarget(models, model), bLoading: false });
            }
        } catch (error) {
            if (generation === this.generation) {
                this.setState({ loadError: errorText(error), bLoading: false });
            }
        }
    }

    private close(): void {

        this.generation++;
        const dialog = this.dialog.current;

        if (dialog) {
            dialog.close();
        }
    }

    private cancel(event: SyntheticEvent): void {

        event.preventDefault();

        if (!this.state.bSaving) {
            this.close();
        }
    }

    private toggle(): void {

        this.setState({ bInstruct: !this.state.bInstruct });

        if (!this.state.bInstruct) {
            if (!/^[@＠]/.test(this.props.text.trimStart())) {
                this.mention(0);
            }
        }
    }

    private showMembers(): void {

        this.props.onMention('@ ' + this.body());
    }

    private body(): string {

        const { task, text } = this.props;
        let body = text.trimStart();

        if (/^[@＠]/.test(body)) {
            const command = parseCommand(membersOf(task), body, false);
            body = command.text.replace(/^[@＠]主\s*Agent\s*/i, '');
        }

        return body;
    }

    private mention(index: number): void {

        const binding = (this.props.task.bindings ?? [])[index];
        this.props.onMention('@' + roleName(index, binding) + ' ' + this.body());
    }

    private chooseMember(event: ChangeEvent<HTMLSelectElement>): void {

        const member = Number(event.target.value);
        this.setState({ command: { ...this.state.command, member }, error: '' });
    }

    private chooseModel(event: ChangeEvent<HTMLSelectElement>): void {

        this.setState({ selected: Number(event.target.value), error: '' });
    }

    private changeAction(action: string): void {

        const command = { ...this.state.command, action };

        if (action === 'role') {
            if (command.member === 0) {
                command.member = -1;
            }
        }

        this.setState({ command, error: '' });

        if (action === 'replace') {
            if (!this.state.bLoading) {
                if (!this.state.models.length) {
                    this.setState({ bLoading: true, loadError: '' });
                    this.generation += 1;
                    void this.load(command.model, this.generation);
                }
            }
        }
    }

    private warning(): string {

        const { command, snapshot, selected, bLoading, models, loadError } = this.state;
        let warning = '';

        if (!canChat(snapshot)) {
            warning = '当前任务没有可用的已验证成员，消息未发送。';
        } else if (snapshot.sequence !== this.props.task.sequence) {
            warning = '任务有新进展，请返回后重新确认。';
        } else if (command.member < 0) {
            warning = '请明确选择一名目标成员。';
        } else if (command.action === 'chat') {
            if (!command.text.trim()) {
                warning = '请返回并在成员名称后输入消息。';
            }
        } else if (command.action === 'role') {
            if (command.member === 0) {
                warning = '主 Agent 的角色固定。';
            } else if (!canChangeRole(snapshot)) {
                warning = '当前任务不能修改角色。';
            }
        } else if (!this.props.bEditable) {
            warning = '此阶段仅支持对话，无法更改任务。';
        } else if (command.action === 'replace') {
            if (bLoading) {
                warning = '正在读取模型配置…';
            } else if (loadError) {
                warning = loadError;
            } else if (!models.length) {
                warning = '请先在 CLI 管理中配置模型。';
            } else if (selected < 0) {
                warning = '请选择唯一的替换模型。';
            }
        } else if (command.action === 'remove') {
            if (command.member === 0) {
                if (snapshot.status !== 'running') {
                    warning = '任务已暂停，可直接替换主办模型。';
                }
            }
        } else if (!command.text.trim()) {
            warning = '请返回并在成员名称后输入消息。';
        }

        return warning;
    }

    private async submit(): Promise<void> {

        const { command, snapshot, models, selected } = this.state;
        const save = this.props.onSaved;
        const { action, member, text } = command;
        this.setState({ bSaving: true, error: '' });

        try {
            let next: TaskSnapshot;
            let bClear = false;

            if (action === 'role') {
                const binding = (snapshot.bindings ?? [])[member];
                next = await changeAgentRole(snapshot, member, !binding.bExecutor);
            } else {
                const choice = action === 'replace' ? models[selected].choice : undefined;
                next = await contactAgent(snapshot, member, action, text || undefined, choice);
                this.setState({ bInstruct: false });
                bClear = Boolean(text);
            }

            this.close();
            save(next, bClear);
        } catch (error) {
            this.setState({ error: errorText(error) });
        } finally {
            this.setState({ bSaving: false });
        }
    }

    private confirmation(): ReactElement {

        const { command, snapshot, models, selected, bSaving, error } = this.state;
        const { action, member, text } = command;
        const bTeam = ['replace', 'remove', 'role'].includes(action);
        const members = membersOf(snapshot);
        const warning = this.warning();
        const title = action === 'chat' ? '独立对话' : '下达指令';
        const bReplace = action === 'replace';
        const bRole = action === 'role';
        let change = '';
        let info: string;
        const quote = bRole ? '' : text;

        if (bRole) {
            info = roleNotice(snapshot, member);

            if (member > 0) {
                const bExecutor = members[member].choice.bExecutor;
                change = bExecutor ? '当前为执行 → 改为复审' : '当前为复审 → 改为执行';
            }
        } else {
            info = notice(action, member, snapshot);
        }

        return <dialog ref={this.dialog} className="agent-dialog" aria-labelledby="agent-title" onCancel={this.cancel.bind(this)}>
            <h2 id="agent-title">{bTeam ? '角色/模型管理' : title}</h2>
            <ModelReminders />
            {quote && <blockquote>{quote}</blockquote>}
            <fieldset disabled={bSaving}>
                {bTeam && <div>
                    {canChangeRole(snapshot) && <button type="button" aria-pressed={bRole}
                        onClick={this.changeAction.bind(this, 'role')}>修改角色</button>}
                    {this.props.bEditable && <button type="button" aria-pressed={bReplace}
                        onClick={this.changeAction.bind(this, 'replace')}>替换模型</button>}
                    {this.props.bEditable && <button type="button" aria-pressed={action === 'remove'}
                        onClick={this.changeAction.bind(this, 'remove')}>移除成员</button>}
                </div>}
                <label>目标成员
                    <select aria-label="目标成员" value={member} onChange={this.chooseMember.bind(this)}>
                        <option value="-1">选择成员…</option>
                        {members.map(bRole ? roleOption : option)}
                    </select>
                </label>
                {bReplace && <label>替换模型
                    <select aria-label="替换模型" value={selected} onChange={this.chooseModel.bind(this)}>
                        <option value="-1">选择新模型…</option>
                        {models.map(option)}
                    </select>
                </label>}
            </fieldset>
            {member >= 0 && <strong>{members[member].label}
                {bReplace && selected >= 0 && ' → ' + models[selected].label}</strong>}
            {change && <p><strong>{change}</strong></p>}
            <p>{info}</p>
            {(error || warning) && <p role="alert">{error || warning}</p>}
            <div className="agent-actions">
                <button type="button" className="secondary" disabled={bSaving} onClick={this.close.bind(this)}>返回</button>
                <button type="button" className="primary" disabled={bSaving || Boolean(warning)} onClick={this.submit.bind(this)}>
                    {bSaving ? '提交中…' : '确认' + labels[action]}
                </button>
            </div>
        </dialog>;
    }

    private memberButton(member: Target, index: number): ReactElement {

        return <button type="button" key={index} onClick={this.mention.bind(this, index)}>{member.label}</button>;
    }

    public render(): ReactElement {

        const { task, text, bBusy, bEditable } = this.props;
        const { bInstruct } = this.state;
        const bMention = /^[@＠]/.test(text.trimStart());
        let bManage = bEditable;

        if (!bManage) {
            bManage = canChangeRole(task);
        }

        return <>
            {canChat(task) && <div className="agent-tools">
                <button type="button" disabled={bBusy} onClick={this.showMembers.bind(this)}>@ 成员</button>
                {bEditable && <button type="button" disabled={bBusy} aria-pressed={bInstruct && bMention}
                    onClick={this.toggle.bind(this)}>下达指令</button>}
                {bManage && <button type="button" disabled={bBusy} onClick={this.manage.bind(this)}>角色/模型管理</button>}
                {/^[@＠](?:\s|$)/.test(text.trimStart()) && <div className="agent-list">
                    {membersOf(task).map(this.memberButton.bind(this))}
                </div>}
            </div>}
            {this.confirmation()}
        </>;
    }
}
