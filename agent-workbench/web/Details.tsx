import {
    Component, createRef, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactElement
} from 'react';
import { ChevronDown, LockKeyhole, SendHorizontal, UsersRound } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { errorText, instruct, recordNote } from './api';
import { describeAgent, type CliBinding } from '../shared/cli';
import { ExecutionPanel } from './ExecutionPanel';
import { TaskProgress } from './TaskProgress';
import { Conversation } from './Conversation';
import './conversation.css';

function renderBinding(binding: CliBinding): ReactElement {

    const { config, verification } = binding;
    const { provider, model, bPassed, message } = verification;

    return <li key={JSON.stringify([config.id, provider, model])}>
        <span className={bPassed ? 'badge' : 'badge pending'}>{bPassed ? '已验证' : '未通过'}</span>
        <span>{describeAgent(config, verification)}</span>
        <small>{message}</small>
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

export class Members extends Component<{ bindings: CliBinding[] }> {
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

        const { bindings } = this.props;
        let members = <></>;

        if (bindings.length > 0) {
            members = <details ref={this.panel} className="bindings" onKeyDown={this.close.bind(this)}>
                <summary aria-label="创建时的 CLI 配置" title="查看任务中已检查的 Agent">
                    <UsersRound size={17} />{bindings.length}<ChevronDown size={14} />
                </summary>
                <section>
                    <h2>创建时的 CLI 配置</h2>
                    <ul>{bindings.map(renderBinding)}</ul>
                </section>
            </details>;
        }

        return members;
    }
}

export class Details extends Component<DetailsProps> {
    private readonly conversation = createRef<Conversation>();

    private readonly composer = createRef<HTMLTextAreaElement>();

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

        if (window.confirm('追加需求将中止当前调用，保留历史记录，并请主办模型重新制定方案。确认继续？')) {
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
        let bBlocked = bBusy;

        if (!bBlocked) {
            bBlocked = !instruction.trim();
        }

        return <section className="composer instruction">
            <textarea aria-label="追加需求" placeholder="输入需要模型执行的补充要求…" maxLength={4000}
                value={instruction} disabled={bBusy} onChange={this.changeInstruction.bind(this)} />
            {bAllowed && <footer>
                <span>将中止当前调用，保留历史并重新制定方案</span>
                <button className="primary" disabled={bBlocked} onClick={this.sendInstruction.bind(this)}>追加需求</button>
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

                    if (this.state.text.trim()) {
                        const form = event.currentTarget.form;

                        if (form) {
                            form.requestSubmit();
                        }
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
        let bInstruction = bAllowed;

        if (!bInstruction) {
            bInstruction = this.state.instruction.length > 0;
        }

        let bLocked = bRunning || bExecuting;

        if (!bLocked) {
            bLocked = bBusy;
        }

        let bDisabled = bBusy;

        if (!bRunning) {
            bDisabled = bBusy || text.length > 0;
        }

        let placeholder = bRunning ? '正在验证模型，结束后可留言' : '输入消息…';

        if (bExecuting) {
            placeholder = '正在执行，结束后可留言';
        }

        return <article className="details">
            <Conversation task={task} ref={this.conversation} />
            {bShowProgress && <TaskProgress key={progressKey(task)} task={task}
                onBusy={this.props.onBusy} onSaved={this.progressSaved.bind(this)} bDisabled={bDisabled} />}
            {!bShowProgress && <ExecutionPanel key={reviewKey(task)} task={task} onBusy={this.operationBusy.bind(this)}
                onSaved={this.progressSaved.bind(this)} bDisabled={bBusy} />}
            {error && <div className="error" role="alert">{error}</div>}
            {bInstruction && this.instructionBox(bAllowed)}
            <form className="composer" hidden={bAllowed} onSubmit={this.addNote.bind(this)}>
                <textarea aria-label="会话消息" ref={this.composer} value={text} maxLength={4000} disabled={bLocked}
                    onChange={this.changeNote.bind(this)} onKeyDown={this.shortcut.bind(this)}
                    placeholder={placeholder} required />
                <footer>
                    <span><LockKeyhole size={13} />仅保存到本地会话</span>
                    <small>Enter 发送 · Shift + Enter 换行</small>
                    <button className="primary" disabled={bLocked || !text.trim()}>
                        <SendHorizontal size={15} />发送
                    </button>
                </footer>
            </form>
        </article>;
    }
}
