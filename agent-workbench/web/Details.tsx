import {
    Component, createRef, type ChangeEvent, type ContextType, type FormEvent, type KeyboardEvent, type ReactElement
} from 'react';
import { ChevronDown, LockKeyhole, SendHorizontal, UsersRound } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { errorText, instruct, recordNote } from './api';
import { describeAgent, describeOptions, type CliChoice } from '../shared/cli';
import type { MemberState } from '../shared/member-status';
import { ExecutionPanel } from './ExecutionPanel';
import { TaskProgress } from './TaskProgress';
import { Conversation } from './Conversation';
import { MemberBadge, MemberStrip, StatesContext } from './MemberStatus';
import { AgentTools } from './AgentTools';
import { roleName } from './AgentCommand';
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
        <b>@{roleName(index)}</b>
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

    private readonly extra = createRef<HTMLTextAreaElement>();

    private readonly tools = createRef<AgentTools>();

    private focusInput(): void {

        const input = canInstruct(this.props.task) ? this.extra.current : this.composer.current;

        if (input) {
            input.focus();
        }

        this.updateDirty();
    }

    private mention(text: string): void {

        if (canInstruct(this.props.task)) {
            this.setState({ instruction: text, error: '' }, this.focusInput);
        } else {
            this.setState({ text, error: '' }, this.focusInput);
        }
    }

    private agentSaved(bInstruction: boolean, task: TaskSnapshot, bClear: boolean): void {

        this.props.onSaved(task);

        if (bClear) {
            if (bInstruction) {
                this.clearInstruction();
            } else {
                this.setState({ text: '' }, this.sent);
            }
        }
    }

    private preview(): void {

        const tools = this.tools.current;

        if (tools) {
            tools.preview();
        }
    }

    public state = { text: '', instruction: '', error: '', bBusy: false };

    private updateDirty(): void {

        const { text, instruction } = this.state;
        this.props.onDirty(text.length + instruction.length > 0);
    }

    private changeInstruction(event: ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ instruction: event.target.value, error: '' }, this.updateDirty);
    }

    private clearInstruction(): void {

        this.setState({ instruction: '' }, this.updateDirty);
    }

    private async sendInstruction(): Promise<void> {

        const { task } = this.props;
        const text = this.state.instruction.trim();

        if (/^[@＠]/.test(text)) {
            this.preview();
        } else if (window.confirm('追加需求将中止当前调用，保留历史记录，并请主办模型重新制定方案。确认继续？')) {
            this.operationBusy(true);
            this.setState({ error: '' });

            try {
                const next = await instruct(task, text);
                this.props.onSaved(next);
                this.clearInstruction();
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                this.operationBusy(false);
            }
        }
    }

    private instructionBox(bAllowed: boolean): ReactElement {

        const { instruction, bBusy } = this.state;
        const bMention = /^\s*[@＠]/.test(instruction);
        let keyDown;

        if (bAllowed) {
            if (bMention) {
                keyDown = this.shortcut.bind(this);
            }
        }

        let bBlocked = bBusy;

        if (!bBlocked) {
            bBlocked = !instruction.trim();
        }

        return <section className="composer instruction">
            <textarea aria-label="追加需求" ref={this.extra} placeholder="追加需求，或 @成员 对话…" maxLength={4000}
                value={instruction} disabled={bBusy} onChange={this.changeInstruction.bind(this)} onKeyDown={keyDown} />
            {bAllowed && <footer>
                <span>{bMention ? 'Enter 确认收件人 · Shift + Enter 换行' : '将中止当前调用，保留历史并重新制定方案'}</span>
                <button className="primary" disabled={bBlocked} onClick={this.sendInstruction.bind(this)}>
                    {bMention ? '发送给成员' : '追加需求'}
                </button>
            </footer>}
            {!bAllowed && <footer>
                <span>阶段已变化，追加需求未发送，请先复制保留。</span>
                <button className="secondary" disabled={bBusy} onClick={this.clearInstruction.bind(this)}>丢弃草稿</button>
            </footer>}
        </section>;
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

                    const form = event.currentTarget.form;

                    if (!form) {
                        this.preview();
                    } else if (this.state.text.trim()) {
                        form.requestSubmit();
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

    private async addNote(event: FormEvent): Promise<void> {

        event.preventDefault();
        const text = this.state.text;

        if (!text.trim()) {
            this.setState({ error: '请输入消息。' });
        } else if (/^\s*[@＠]/.test(text)) {
            this.preview();
        } else if (this.props.task.status === 'running') {
            this.setState({ error: '执行中请先 @成员，结束后可留言。' });
        } else if (!this.state.bBusy) {
            this.props.onBusy(true);
            this.setState({ bBusy: true, error: '' });

            try {
                const task = await recordNote(this.props.task, text);
                this.props.onSaved(task);
                this.setState({ text: '', bBusy: false }, this.sent);
            } catch (error) {
                this.setState({ error: errorText(error), bBusy: false });
            } finally {
                this.props.onBusy(false);
            }
        }
    }

    public render(): ReactElement {

        const { task } = this.props;
        const { text, bBusy, error } = this.state;
        const bRunning = task.status === 'preparing';

        const bShowProgress =    bRunning
                              || task.status === 'failed'
                              || task.status === 'interrupted';

        const bExecuting = task.status === 'running';
        const bAllowed = canInstruct(task);
        let bEditable = bAllowed;

        if (!bEditable) {
            if (task.execution) {
                if (['execution_failed', 'execution_interrupted', 'awaiting_review'].includes(task.status ?? '')) {
                    bEditable = ['plan', 'plan_review', 'code', 'code_review'].includes(task.execution.stage);
                }
            }
        }

        let bInstruction = bAllowed;

        if (!bInstruction) {
            bInstruction = this.state.instruction.length > 0;
        }

        let bLocked = bRunning || bAllowed;

        if (!bLocked) {
            bLocked = bBusy;
        }

        let bDisabled = bBusy;

        if (!bRunning) {
            bDisabled = bBusy || text.length > 0;
        }

        let placeholder = bRunning ? '正在验证模型，结束后可留言' : '输入消息…';

        if (bExecuting) {
            placeholder = '执行中可 @成员 对话，结束后可留言';
        }

        return <article className="details">
            <MemberStrip />
            <Conversation task={task} ref={this.conversation} />
            {bShowProgress && <TaskProgress key={progressKey(task)} task={task}
                onBusy={this.props.onBusy} onSaved={this.progressSaved.bind(this)} bDisabled={bDisabled} />}
            {!bShowProgress && <ExecutionPanel key={reviewKey(task)} task={task} onBusy={this.operationBusy.bind(this)}
                onSaved={this.progressSaved.bind(this)} bDisabled={bBusy} />}
            {error && <div className="error" role="alert">{error}</div>}
            <AgentTools ref={this.tools} task={task} bBusy={bBusy} bEditable={bEditable}
                text={bAllowed ? this.state.instruction : text} onMention={this.mention.bind(this)}
                onSaved={this.agentSaved.bind(this, bAllowed)} />
            {bInstruction && this.instructionBox(bAllowed)}
            <form className="composer" hidden={bAllowed} onSubmit={this.addNote.bind(this)}>
                <textarea aria-label="会话消息" ref={this.composer} value={text} maxLength={4000} disabled={bLocked}
                    onChange={this.changeNote.bind(this)} onKeyDown={this.shortcut.bind(this)}
                    placeholder={placeholder} required />
                <footer>
                    {/^\s*[@＠]/.test(text)
                        ? <span>确认后发送给指定成员</span>
                        : <span><LockKeyhole size={13} />仅保存到本地会话</span>}
                    <small>Enter 发送 · Shift + Enter 换行</small>
                    <button className="primary" disabled={bLocked || !text.trim()}>
                        <SendHorizontal size={15} />发送
                    </button>
                </footer>
            </form>
        </article>;
    }
}
