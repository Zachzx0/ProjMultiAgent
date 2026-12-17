import React from 'react';
import type { ChatMessage, LiveOutput, ProjectChange, TaskEvent, TaskSnapshot } from '@workbench/contracts';
import { formatMessageTime, liveStart } from '@workbench/message-time';
import './conversation.css';

type Translate = (key: string) => string;

interface HistoryProps {
    task: TaskSnapshot;

    t: Translate;
}

interface ConversationProps extends HistoryProps {
    output: LiveOutput;
}

interface ScrollState {
    bAbove: boolean;
}

const requirementKinds = ['created', 'submitted', 'edited'];

function messageTime(iso = ''): React.ReactNode {

    const text = formatMessageTime(iso);

    return text && <time dateTime={iso}>{text}</time>;
}

function messagesOf(event: TaskEvent, task: TaskSnapshot, latest: number): ChatMessage[] {

    let messages = event.messages;

    // 旧库只有最新正文，更早的编辑保留当时的事件说明。
    if (!messages || messages.length === 0) {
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

function avatar(role: string, tone: number): React.ReactElement {

    let icon = <>
        <rect x="4" y="7" width="16" height="13" rx="3" />
        <path d="M9 3h3v4M2 12v3m20-3v3M9 12v3m6-3v3" />
    </>;

    if (role === 'user') {
        icon = <><circle cx="12" cy="8" r="4" /><path d="M5 21v-1a7 5 0 0 1 14 0v1" /></>;
    } else if (role === 'dispatch') {
        icon = <>
            <rect x="9" y="2" width="6" height="6" rx="1" />
            <rect x="2" y="16" width="6" height="6" rx="1" />
            <rect x="16" y="16" width="6" height="6" rx="1" />
            <path d="M12 8v4m-7 4v-4h14v4" />
        </>;
    }

    return <span className="wb-avatar" data-tone={tone} aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
    </span>;
}

export function changeTitle(change: ProjectChange, t: Translate): string {

    let action = change.before ? 'wbReplace' : 'wbAddFile';

    if (change.operation === 'delete') {
        action = 'wbDeleteFile';
    } else if (change.operation === 'rename') {
        action = 'wbRenameFile';
    }

    const destination = change.destination ? ` → ${change.destination}` : '';

    return `${t(action)} · ${change.path}${destination}`;
}

function changeView(change: ProjectChange, index: number, t: Translate): React.ReactElement {

    const bEdit = (change.operation ?? 'edit') === 'edit';

    return <details key={`${change.path}-${index}`} className="wb-change">
        <summary>{changeTitle(change, t)}</summary>
        {change.before && <><strong>{t('wbBefore')}</strong><pre className="wb-before">{change.before}</pre></>}
        {bEdit && <><strong>{t('wbAfter')}</strong><pre>{change.after || t('wbDeletePart')}</pre></>}
    </details>;
}

function sourceView(item: ChatMessage, t: Translate): React.ReactNode {

    const rows = [];
    const changes = item.changes ?? [];

    for (const source of item.reviewSources ?? []) {
        const { member, provider, model, transport, bResultQuoted, matchingChanges } = source;
        const count = source.toolCalls ?? t('wbUsageUnknown');
        const matches = [];

        for (const index of matchingChanges) {
            const change = changes[index];

            if (change) {
                matches.push(<li key={index}>#{index + 1} · {change.path}</li>);
            }
        }

        rows.push(<li key={member}>
            <strong>{t('wbExecutor')} {member} · {provider} / {model}</strong>
            <p>{transport} · {t('wbObservedCalls')} {count}</p>
            <p>{t(bResultQuoted ? 'wbSourceQuoted' : 'wbSourceNotQuoted')}</p>
            {matches.length > 0 && <>{t('wbSourceMatches')}<ul>{matches}</ul></>}
        </li>);
    }

    return rows.length > 0 && <details className="wb-change wb-sources">
        <summary>{t('wbSourceRecords')} · {rows.length}</summary>
        <ul>{rows}</ul>
        <small>{t('wbSourceLimits')}</small>
    </details>;
}

function messageView(item: ChatMessage, kind: string, tone: number, t: Translate): React.ReactElement {

    const { role, model, sessionId, round } = item;
    let name = item.name || 'Agent';
    let badge = '';

    if (role === 'user') {
        name = t('wbMe');

        if (requirementKinds.includes(kind)) {
            name += ` · ${t(kind === 'edited' ? 'wbUpdatedBrief' : 'wbBrief')}`;
        } else if (kind === 'note') {
            badge = t('wbLocal');
        }
    } else if (role === 'dispatch') {
        name = t('wbDispatch');
        badge = t('wbVerifyDispatch');

        if (kind === 'agent_chat') {
            badge = t('wbDirect');
        } else if (['execution', 'team'].includes(kind)) {
            badge = t('wbRunDispatch');
        }
    } else if (role === 'live') {
        badge = t('wbLive');
    }

    const stage = [];

    if (item.stage) {
        stage.push(item.stage);
    }

    if (round !== undefined) {
        stage.push(t('wbRound').replace('%n', String(round)));
    }

    const changes = [];

    for (const change of item.changes ?? []) {
        changes.push(changeView(change, changes.length, t));
    }

    return <div className="wb-message" data-role={role}>
        {avatar(role, tone)}
        <div className="wb-speech">
            <div className="wb-speaker">
                <span>{name}</span>
                {badge && <small>{badge}</small>}
                {stage.length > 0 && <small>{stage.join(' · ')}</small>}
                {model && <span className="wb-model">{model}</span>}
                {messageTime(item.createdAt)}
            </div>
            <div className="wb-bubble">
                <p>{item.text}</p>
                {changes}
                {item.reviewSources && sourceView(item, t)}
            </div>
            {sessionId && <span className="wb-session-id">{t('wbSession')} · {sessionId}</span>}
        </div>
    </div>;
}

function renderHistory({ task, t }: HistoryProps): React.ReactElement {

    const agents = new Map<string, number>();
    const rows = [];
    let latest = -1;

    for (const event of task.events) {
        if (requirementKinds.includes(event.kind)) {
            latest = event.sequence;
        }
    }

    if (latest === -1) {
        if (task.content) {
            const brief = { role: 'user', text: task.content, createdAt: task.createdAt };
            rows.push(<li key="brief">{messageView(brief, 'created', 0, t)}</li>);
        }
    }

    for (const event of task.events) {
        const messages = messagesOf(event, task, latest);

        for (const [index, item] of messages.entries()) {
            let tone = 0;

            if (item.role === 'agent') {
                const id = item.agentId ?? JSON.stringify([item.name, item.model]);
                tone = agents.get(id) ?? agents.size;
                agents.set(id, tone);
            }

            const createdAt = item.createdAt ?? event.createdAt;
            let body;

            if (item.role === 'system') {
                body = <div className="wb-system-line">{item.text}{messageTime(createdAt)}</div>;
            } else {
                body = messageView({ ...item, createdAt }, event.kind, tone % 8, t);
            }

            rows.push(<li key={`${event.sequence}-${index}`}>{body}</li>);
        }
    }

    return <>{rows}</>;
}

// 实时预览会高频刷新，历史只在任务或语言变化时重新生成。
const History = React.memo(renderHistory);

function liveRows({ task, output, t }: ConversationProps): React.ReactElement[] {

    const rows = [];

    if (    task.status === 'running'
        ||  task.status === 'preparing') {
        if (output.sequence === task.sequence) {
            const counts = new Map<string, number>();

            for (const entry of output.entries) {
                const { name } = entry;
                const ordinal = counts.get(name) ?? 0;
                counts.set(name, ordinal + 1);

                const message = { role: 'live', name, text: entry.text || t('wbWaiting'), createdAt: liveStart(entry) };
                let reminder = '';

                if (entry.timing) {
                    const { reminderMinutes = 0, finishedAt } = entry.timing;

                    if (finishedAt === undefined) {
                        if (reminderMinutes > 0) {
                            reminder = t('advIdleNotice').replace('{minutes}', String(reminderMinutes));
                        }
                    }
                }

                rows.push(<li key={`live-${name}-${ordinal}`}>
                    {messageView(message, '', rows.length % 8, t)}
                    {reminder && <p className="wb-system-line" role="status">{reminder}</p>}
                </li>);
            }
        }

        if (rows.length === 0) {
            rows.push(<li key="waiting" className="wb-system-line">{t('wbWaiting')}</li>);
        }
    }

    return rows;
}

function atBottom(log: HTMLElement): boolean {

    // 缩放时 scrollTop 可带小数，另两个高度是整数。
    return log.scrollHeight - log.clientHeight - log.scrollTop <= 1;
}

export class Conversation extends React.PureComponent<ConversationProps, ScrollState, boolean> {
    public state: ScrollState = { bAbove: false };

    private readonly log = React.createRef<HTMLOListElement>();

    private readonly checkPosition = this.trackPosition.bind(this);

    private observer?: ResizeObserver;

    public componentDidMount(): void {

        const log = this.log.current;

        if (log) {
            this.followLatest();
            log.addEventListener('toggle', this.checkPosition, true);

            if (typeof ResizeObserver !== 'undefined') {
                this.observer = new ResizeObserver(this.followLatest.bind(this));
                this.observer.observe(log);
            }
        }
    }

    public componentWillUnmount(): void {

        const log = this.log.current;

        if (log) {
            log.removeEventListener('toggle', this.checkPosition, true);
        }

        if (this.observer) {
            this.observer.disconnect();
        }
    }

    public getSnapshotBeforeUpdate(): boolean {

        const log = this.log.current;
        let bAtBottom = false;

        if (log) {
            bAtBottom = atBottom(log);
        }

        return bAtBottom;
    }

    public componentDidUpdate(_props: ConversationProps, _state: ScrollState, bAtBottom: boolean): void {

        if (bAtBottom) {
            this.followLatest();
        } else {
            this.trackPosition();
        }
    }

    public render(): React.ReactElement {

        const { task, t } = this.props;

        return <div className="wb-thread">
            <ol ref={this.log} className="wb-messages" role="log" aria-label={t('wbEvents')} tabIndex={0}
                onScroll={this.checkPosition} onWheel={this.pauseFollow.bind(this)}>
                <History task={task} t={t} />
                {liveRows(this.props)}
            </ol>
            {this.state.bAbove && <button type="button" className="wb-jump" onClick={this.jumpToLatest.bind(this)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v16m-7-7 7 7 7-7" /></svg>
                {t('wbLatest')}
            </button>}
        </div>;
    }

    private followLatest(): void {

        const log = this.log.current;

        if (log) {
            if (!this.state.bAbove) {
                log.scrollTop = log.scrollHeight;
            }
        }
    }

    private jumpToLatest(): void {

        const log = this.log.current;

        if (log) {
            log.focus({ preventScroll: true });
            log.scrollTop = log.scrollHeight;
            this.trackPosition();
        }
    }

    private pauseFollow(event: React.WheelEvent<HTMLOListElement>): void {

        // 向上滚轮先于 scroll 事件到达，避免此时新一帧输出拉回底部。缩放手势不打断跟随。
        if (!event.ctrlKey) {
            if (event.deltaY < 0) {
                if (event.currentTarget.scrollTop > 0) {
                    this.setState({ bAbove: true });
                }
            }
        }
    }

    private trackPosition(): void {

        const log = this.log.current;

        if (log) {
            const bAbove = !atBottom(log);

            if (bAbove !== this.state.bAbove) {
                this.setState({ bAbove });
            }
        }
    }
}
