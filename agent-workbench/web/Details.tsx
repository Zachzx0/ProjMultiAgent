import {
    Component, createRef, type ChangeEvent, type ContextType, type FormEvent, type KeyboardEvent, type ReactElement
} from 'react';
import { ChevronDown, LockKeyhole, SendHorizontal, UsersRound } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { contactAgent, errorText, instruct, recordNote } from './api';
import { describeAgent, describeOptions, type CliChoice } from '../shared/cli';
import type { MemberState } from '../shared/member-status';
import { UsagePanel } from '../shared/UsagePanel';
import { ExecutionPanel } from './ExecutionPanel';
import { TaskProgress } from './TaskProgress';
import { Conversation } from './Conversation';
import { MemberBadge, MemberStrip, StatesContext } from './MemberStatus';
import { AgentTools } from './AgentTools';
import { agentKey, canMessageLead, canReplan, roleName } from '../shared/agents';
import './conversation.css';

function renderBinding(choices: CliChoice[], member: MemberState): ReactElement {

    const { id, binding, index, name, status } = member;
    let description = name;
    let result = status === 'busy' ? '验证中' : '待验证';
    let message = '';
    let bPassed = false;

    if (binding) {
        const { config, verification } = binding;
        description = describeAgent(config, verification) + describeOptions(binding);
        bPassed = verification.bPassed;
        result = bPassed ? '已验证' : '未通过';
        message = verification.message;
    } else if (choices[index]) {
        const choice = choices[index];
        description = choice.provider + ' / ' + choice.model + describeOptions(choice);
    }

    return <li key={id}>
        <b>@{roleName(index, binding ?? choices[index])}</b>
        <MemberBadge index={index} />
        <span className={bPassed ? 'badge' : 'badge pending'}>{result}</span>
        <span>{description}</span>
        {message && <small>{message}</small>}
    </li>;
}

function progressKey(task: TaskSnapshot): number {

    let key = 0;

    // 同轮进度、编辑或留言保留本页操作。其他窗口中断后重试则须重新确认。
    for (const event of task.events) {
        if (['created', 'submitted', 'preparing', 'failed', 'interrupted'].includes(event.kind)) {
            key = event.sequence;
        }
    }

    return key;
}

function reviewKey(task: TaskSnapshot): number {

    let key = 0;

    // 留言不改变候选版本。跨页推进复审后，不沿用上一版的修改意见。
    if (task.status === 'awaiting_review') {
        for (const event of task.events) {
            if (event.kind === 'execution') {
                key = event.sequence;
            }
        }
    }

    return key;
}

function canInstruct(task: TaskSnapshot): boolean {

    let bAllowed = false;

    if (task.status === 'running') {
        if (task.execution) {
            bAllowed = ['plan', 'plan_review', 'code', 'code_review'].includes(task.execution.stage);
        }
    }

    return bAllowed;
}

interface DetailsProps {
    task: TaskSnapshot;

    onSaved: (task: TaskSnapshot) => void;

    onDirty: (bDirty: boolean) => void;

    onBusy: (bBusy: boolean) => void;
}

export class Members extends Component<{ choices: CliChoice[] }> {
    public static contextType = StatesContext;

    public declare context: ContextType<typeof StatesContext>;

    private readonly panel = createRef<HTMLDetailsElement>();

    private readonly dismiss = this.outside.bind(this);

    public componentDidMount(): void {

        document.addEventListener('pointerdown', this.dismiss);
    }

    public componentWillUnmount(): void {

        document.removeEventListener('pointerdown', this.dismiss);
    }

    private outside(event: PointerEvent): void {

        const panel = this.panel.current;

        if (panel) {
            if (!panel.contains(event.target as Node)) {
                panel.open = false;
            }
        }
    }

    private close(event: KeyboardEvent<HTMLDetailsElement>): void {

        if (event.key === 'Escape') {
            event.currentTarget.open = false;
        }
    }

    public render(): ReactElement {

        const states = this.context;
        let members = <></>;

        if (states.length > 0) {
            members = <details ref={this.panel} className="bindings" onKeyDown={this.close.bind(this)}>
                <summary aria-label="当前 CLI 配置" title="查看任务成员和验证结果">
                    <UsersRound size={17} />{states.length}<ChevronDown size={14} />
                </summary>
                <section>
                    <h2>当前 CLI 配置</h2>
                    <ul>{states.map(renderBinding.bind(null, this.props.choices))}</ul>
                </section>
            </details>;
        }

        return members;
    }
}

export class Details extends Component<DetailsProps> {
    private readonly conversation = createRef<Conversation>();

    private readonly composer = createRef<HTMLTextAreaElement>();

    private readonly sendButton = createRef<HTMLButtonElement>();

    private readonly tools = createRef<AgentTools>();

    private focusInput(): void {

        const input = this.composer.current;

        if (input) {
            input.focus();
        }

        this.updateDirty();
    }

    private mention(text: string): void {

        this.setState({ text, error: '' }, this.focusInput);
    }

    private agentSaved(task: TaskSnapshot, bClear: boolean): void {

        this.props.onSaved(task);

        if (bClear) {
            this.setState({ text: '' }, this.sent);
        }
    }

    private preview(): void {

        const tools = this.tools.current;

        if (tools) {
            tools.preview();
        }
    }

    public state = { text: '', error: '', bBusy: false };

    private updateDirty(): void {

        this.props.onDirty(this.state.text.length > 0);
    }

    private sendInstruction(): void {

        if (window.confirm('追加需求将中止当前调用，保留历史记录，并请主办模型重新制定方案。确认继续？')) {
            void this.deliver('instruct');
        }
    }

    private changeNote(event: ChangeEvent<HTMLTextAreaElement>): void {

        const text = event.target.value;
        this.setState({ text, error: '' }, this.updateDirty);
    }

    private shortcut(event: KeyboardEvent<HTMLTextAreaElement>): void {

        if (event.key === 'Enter') {
            if (!event.nativeEvent.isComposing) {
                if (!event.shiftKey) {
                    event.preventDefault();

                    const button = this.sendButton.current;

                    if (button) {
                        button.click();
                    }
                }
            }
        }
    }

    private sent(): void {

        this.updateDirty();
        const log = this.conversation.current;
        const input = this.composer.current;

        if (log) {
            log.latest();
        }

        if (input) {
            input.focus();
        }
    }

    private operationBusy(bBusy: boolean): void {

        this.props.onBusy(bBusy);
        this.setState({ bBusy });
    }

    private progressSaved(task: TaskSnapshot): void {

        this.props.onSaved(task);
        this.updateDirty();
    }

    private submit(event: FormEvent): void {

        event.preventDefault();
        const { task } = this.props;

        if (!canMessageLead(task)) {
            void this.deliver('note');
        } else if (/^\s*[@＠]/.test(this.state.text)) {
            this.preview();
        } else {
            void this.deliver('lead');
        }
    }

    private async deliver(action: string): Promise<void> {

        const { text, bBusy } = this.state;
        const { task } = this.props;

        if (!text.trim()) {
            this.setState({ error: '请输入消息。' });
        } else if (!bBusy) {
            this.operationBusy(true);
            this.setState({ error: '' });

            try {
                let next: TaskSnapshot;

                if (action === 'lead') {
                    next = await contactAgent(task, 0, 'lead', text);
                } else if (action === 'instruct') {
                    next = await instruct(task, text.trim());
                } else {
                    next = await recordNote(task, text);
                }

                this.agentSaved(next, true);
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                this.operationBusy(false);
            }
        }
    }

    private composerBox(): ReactElement {

        const { task } = this.props;
        const { text, bBusy } = this.state;
        const bMention = /^\s*[@＠]/.test(text);
        const bLead = canMessageLead(task);
        const bRunning = task.status === 'running';
        const bPreparing = task.status === 'preparing';
        const [lead] = task.bindings ?? [];
        let bLocked = bBusy;
        let bWaiting = false;
        let placeholder = '写一条本地备注…';
        let hint = '成员验证未完成或未通过，仅可保存本地备注';
        const label = bLead ? '发送' : '保存备注';
        let secondary = <></>;

        if (bPreparing) {
            bLocked = true;
            placeholder = '正在验证模型…';
            hint = '正在验证模型，完成后可输入消息';
        } else if (bLead) {
            placeholder = '向主 Agent 提问…';
            hint = '发给主 Agent · 仅答疑，可能计费';
            bWaiting = (task.chattingAgentIds ?? []).includes(agentKey(lead));

            if (canReplan(task)) {
                placeholder = '向主 Agent 提问，或说明要调整的需求…';
                hint = '发给主 Agent · 明确要求调整会重新规划，可能计费';
            }
        } else if (bRunning) {
            bLocked = true;
            hint = '主 Agent 不可用，执行结束后可保存本地备注';
        } else if (!lead) {
            if (!(task.choices ?? []).length) {
                hint = '未配置成员，仅可保存本地备注';
            }
        }

        let bDisabled = bLocked;

        if (!bDisabled) {
            bDisabled = !text.trim();
        }

        let bSubmitDisabled = bDisabled;

        if (bLead) {
            if (bMention) {
                hint = '确认后发送给指定成员';
            } else {
                if (bWaiting) {
                    hint = '正在等待主 Agent 回复…';
                    bSubmitDisabled = true;
                }

                if (canInstruct(task)) {
                    secondary = <button type="button" className="secondary" disabled={bDisabled}
                        onClick={this.sendInstruction.bind(this)}>追加需求</button>;
                } else if (!bRunning) {
                    secondary = <button type="button" className="secondary" disabled={bDisabled}
                        onClick={this.deliver.bind(this, 'note')}><LockKeyhole size={13} />本地备注</button>;
                }
            }
        }

        return <form className="composer" onSubmit={this.submit.bind(this)}>
            <textarea aria-label="会话消息" ref={this.composer} value={text} maxLength={4000} disabled={bLocked}
                onChange={this.changeNote.bind(this)} onKeyDown={this.shortcut.bind(this)}
                placeholder={placeholder} required />
            <footer>
                <span role="status">{hint}</span>
                <small>Enter 提交 · Shift + Enter 换行</small>
                {secondary}
                <button type="submit" ref={this.sendButton} className="primary" disabled={bSubmitDisabled}>
                    <SendHorizontal size={15} />{label}
                </button>
            </footer>
        </form>;
    }

    public render(): ReactElement {

        const { task } = this.props;
        const { text, bBusy, error } = this.state;
        const bRunning = task.status === 'preparing';

        const bShowProgress =    bRunning
                              || task.status === 'failed'
                              || task.status === 'interrupted';

        const bAllowed = canInstruct(task);
        let bEditable = bAllowed;

        if (!bEditable) {
            if (task.execution) {
                if (['execution_failed', 'execution_interrupted', 'awaiting_review'].includes(task.status ?? '')) {
                    bEditable = ['plan', 'plan_review', 'code', 'code_review'].includes(task.execution.stage);
                }
            }
        }

        let bDisabled = bBusy;

        if (!bRunning) {
            bDisabled = bBusy || text.length > 0;
        }

        return <article className="details">
            <MemberStrip choices={task.choices ?? []} />
            <Conversation task={task} ref={this.conversation} />
            <UsagePanel key={task.id} events={task.events} execution={task.execution} />
            {bShowProgress && <TaskProgress key={progressKey(task)} task={task}
                onBusy={this.props.onBusy} onSaved={this.progressSaved.bind(this)} bDisabled={bDisabled} />}
            {!bShowProgress && <ExecutionPanel key={reviewKey(task)} task={task} onBusy={this.operationBusy.bind(this)}
                onSaved={this.progressSaved.bind(this)} bDisabled={bBusy} />}
            {error && <div className="error" role="alert">{error}</div>}
            <AgentTools ref={this.tools} task={task} bBusy={bBusy} bEditable={bEditable}
                text={text} onMention={this.mention.bind(this)} onSaved={this.agentSaved.bind(this)} />
            {this.composerBox()}
        </article>;
    }
}
