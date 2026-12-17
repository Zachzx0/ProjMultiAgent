import { PureComponent, createRef, type ReactElement } from 'react';
import { ArrowDown, Bot, Network, UserRound } from 'lucide-react';
import type { ChatMessage, TaskEvent, TaskSnapshot } from '../shared/contracts';
import { Changes } from './Changes';
import { formatMessageTime } from '../shared/message-time';

interface Entry extends ChatMessage {
    key: string;

    caption: string;

    dispatch: string;

    bRequirement: boolean;

    avatar: string;
}

function isRequirement(event: TaskEvent): boolean {

    return ['created', 'submitted', 'edited'].includes(event.kind);
}

function messagesOf(event: TaskEvent, task: TaskSnapshot, latest: number): ChatMessage[] {

    let messages = event.messages;

    // 旧数据库只存了最后一版正文，不把今天的内容倒填到早期版本。
    if (!messages) {
        if (event.kind === 'note') {
            messages = [{ role: 'user', text: event.text }];
        } else if (event.sequence === latest) {
            messages = [{ role: 'user', text: task.content }];
        } else if (['preparing', 'progress', 'ready', 'failed'].includes(event.kind)) {
            messages = [{ role: 'dispatch', text: event.text }];
        } else {
            messages = [{ role: 'system', text: event.text }];
        }
    }

    return messages;
}

function captionOf(event: TaskEvent, message: ChatMessage): string {

    let label = message.name || 'Agent';

    if (message.role === 'user') {
        label = '我';

        if (isRequirement(event)) {
            label = event.kind === 'edited' ? '我 · 更新需求' : '我 · 任务需求';
        } else if (event.kind === 'note') {
            label = '我 · 本地备注';
        }
    } else if (message.role === 'dispatch') {
        label = '主 Agent';
    }

    return label;
}

function avatarOf(message: ChatMessage, agents: Map<string, number>): string {

    let avatar = 'avatar';

    if (message.role === 'agent') {
        const identity = message.agentId ?? JSON.stringify([message.name, message.model]);
        let index = agents.get(identity);

        if (index === undefined) {
            index = agents.size;
            agents.set(identity, index);
        }

        const tones = [0, 3, 5, 7, 4, 6, 1, 2];
        avatar += ' tone-' + tones[index % tones.length];
    }

    return avatar;
}

function historyOf(task: TaskSnapshot): Entry[] {

    const agents = new Map<string, number>();
    const entries: Entry[] = [];
    let latest = 0;

    for (const event of task.events) {
        if (isRequirement(event)) {
            latest = event.sequence;
        }
    }

    for (const event of task.events) {
        const messages = messagesOf(event, task, latest);
        let dispatch = '验证调度';

        if (event.kind === 'agent_chat') {
            dispatch = '成员对话';
        } else if (event.kind === 'execution' || event.kind === 'team') {
            dispatch = '执行调度';
        }

        for (const [index, message] of messages.entries()) {
            let bRequirement = event.sequence === latest;

            if (bRequirement) {
                bRequirement = message.role === 'user';
            }

            let createdAt = message.createdAt ?? event.createdAt;

            if (entries.length === 0) {
                if (!createdAt) {
                    createdAt = task.createdAt;
                }
            }

            entries.push({
                ...message, createdAt, bRequirement,
                dispatch,
                key: event.sequence + '-' + index,
                caption: captionOf(event, message),
                avatar: avatarOf(message, agents)
            });
        }
    }

    return entries;
}

function renderMessage(item: Entry): ReactElement {

    const { role, caption, createdAt, bRequirement } = item;
    const bUser = role === 'user';
    const bDispatch = role === 'dispatch';
    const clock = formatMessageTime(createdAt ?? '');
    const timestamp = clock && <time dateTime={createdAt}>{clock}</time>;
    let stage = item.stage;

    if (stage) {
        if (item.round !== undefined) {
            stage += ' · 第 ' + item.round + ' 轮';
        }
    }

    let avatar = <Bot size={22} />;

    if (bUser) {
        avatar = <UserRound size={21} />;
    } else if (bDispatch) {
        avatar = <Network size={21} />;
    }

    let content = <div className="system-line">{timestamp}<span>{item.text}</span></div>;

    if (role !== 'system') {
        content = <div className={'message msg-' + role}>
            <span className={item.avatar} aria-hidden="true">{avatar}</span>
            <div className="speech">
                <div className="speaker">
                    <span>{caption}</span>
                    {bDispatch && <small>{item.dispatch}</small>}
                    {stage && <small>{stage}</small>}
                    {item.model && <span className="model">{item.model}</span>}
                    {timestamp}
                </div>
                <div className={bRequirement ? 'balloon requirement' : 'balloon'}>
                    <p>{item.text}</p>
                    {item.changes && <Changes items={item.changes} />}
                </div>
                {item.sessionId && <span className="session-id">会话 ID · {item.sessionId}</span>}
            </div>
        </div>;
    }

    return <li key={item.key}>{content}</li>;
}

interface HistoryProps {
    task: TaskSnapshot;
}

export class Conversation extends PureComponent<HistoryProps> {
    private readonly log = createRef<HTMLOListElement>();

    public state = { bAbove: false };

    public componentDidMount(): void {

        this.latest();
    }

    public componentDidUpdate(previous: HistoryProps): void {

        if (previous.task.sequence !== this.props.task.sequence) {
            if (!this.state.bAbove) {
                this.latest();
            }
        }
    }

    public latest(): void {

        const log = this.log.current;

        if (log) {
            log.scrollTop = log.scrollHeight;
        }
    }

    private scrolled(): void {

        const log = this.log.current;

        if (log) {
            const bAbove = log.scrollHeight - log.scrollTop - log.clientHeight > 60;

            if (this.state.bAbove !== bAbove) {
                this.setState({ bAbove });
            }
        }
    }

    public render(): ReactElement {

        const entries = historyOf(this.props.task);

        return <div className="thread">
            <ol ref={this.log} className="messages" role="log" aria-label="会话记录" aria-live="polite"
                tabIndex={0} onScroll={this.scrolled.bind(this)}>
                {entries.map(renderMessage)}
            </ol>
            {this.state.bAbove && <button type="button" className="jump" onClick={this.latest.bind(this)}>
                <ArrowDown size={15} />回到最新
            </button>}
        </div>;
    }
}
