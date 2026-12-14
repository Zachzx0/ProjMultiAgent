import { Component, type ContextType, type ReactElement } from 'react';
import { formatMessageTime, liveStart } from '../shared/message-time';
import { OutputContext } from './MemberStatus';
import {
    idleReminderMinutes, reminderDuration, type LiveOutput, type OutputEntry, type RunTiming, type TaskSnapshot
} from '../shared/contracts';

function duration(ms: number): string {

    const seconds = Math.max(0, Math.floor(ms / 1000));

    return Math.floor(seconds / 60) + '分' + String(seconds % 60).padStart(2, '0') + '秒';
}

function nextReminder(minutes: number): string {

    let message = '收到新输出前不再提醒';

    for (const threshold of idleReminderMinutes) {
        if (threshold > minutes) {
            message = `连续无有效输出满 ${reminderDuration(threshold)}时提醒`;
            break;
        }
    }

    return message;
}

class RunClock extends Component<{ timing: RunTiming }> {
    private interval = 0;

    public componentDidMount(): void {

        this.syncTimer();
    }

    public componentDidUpdate(): void {

        this.syncTimer();
    }

    private syncTimer(): void {

        if (this.props.timing.finishedAt !== undefined) {
            window.clearInterval(this.interval);
            this.interval = 0;
        } else if (!this.interval) {
            this.interval = window.setInterval(this.forceUpdate.bind(this), 1000);
        }
    }

    public componentWillUnmount(): void {

        window.clearInterval(this.interval);
    }

    public render(): ReactElement {

        const { startedAt, lastActivityAt, reminderMinutes = 0, finishedAt } = this.props.timing;
        const end = finishedAt ?? Date.now();
        const bRunning = finishedAt === undefined;
        let activity = bRunning ? '尚无有效输出' : '未收到有效输出';

        if (lastActivityAt > 0) {
            activity = (bRunning ? '上次输出距今 ' : '结束前无有效输出 ') + duration(end - lastActivityAt);
        }

        const activeReminder = bRunning ? reminderMinutes : 0;

        return <div className="run-timing">
            <span>{bRunning ? '已运行 ' : '已结束 · 用时 '}{duration(end - startedAt)}</span>
            <span>{activity}</span>
            {bRunning && <span>{nextReminder(activeReminder)}</span>}
            {activeReminder > 0 && <span className="silence-reminder" role="status">
                连续无有效输出已满 {reminderDuration(activeReminder)}，模型可能仍在工作，不会自动中断。
            </span>}
        </div>;
    }
}

function preview(entry: OutputEntry, index: number): ReactElement {

    const iso = liveStart(entry);
    const timestamp = iso && <time dateTime={iso}>{formatMessageTime(iso)}</time>;

    return <div key={index}>
        <strong>{entry.name}</strong>
        {timestamp}
        {entry.timing && <RunClock timing={entry.timing} />}
        {entry.text && <pre>{entry.text}</pre>}
    </div>;
}

export class StreamPreview extends Component<{ task: TaskSnapshot }> {
    public static contextType = OutputContext;

    public declare context: ContextType<typeof OutputContext>;

    private stream?: EventSource;

    private memberSignature = '';

    public state = { output: { sequence: -1, entries: [] } as LiveOutput, bOffline: false };

    public componentDidMount(): void {

        this.subscribe();
    }

    public componentDidUpdate(): void {

        // 普通断线由浏览器重连。服务返回 204 后须等任务刷新再建立新订阅。
        if (this.stream) {
            if (this.stream.readyState === EventSource.CLOSED) {
                if (this.props.task.sequence !== this.subscriptionSequence) {
                    this.subscribe();
                }
            }
        }
    }

    private subscriptionSequence = -1;

    private subscribe(): void {

        this.subscriptionSequence = this.props.task.sequence;
        const stream = new EventSource('/api/tasks/' + encodeURIComponent(this.props.task.id) + '/stream');
        this.stream = stream;
        stream.addEventListener('output', this.receive.bind(this));
        stream.onerror = this.disconnected.bind(this);
        stream.onopen = this.connected.bind(this);
    }

    public componentWillUnmount(): void {

        if (this.stream) {
            this.stream.close();
        }
    }

    private connected(): void {

        this.setState({ bOffline: false });
    }

    private disconnected(): void {

        this.setState({ bOffline: true });
    }

    private receive(event: MessageEvent<string>): void {

        const output: LiveOutput = JSON.parse(event.data);

        // 推送可能先于任务详情刷新到达，保留下一阶段的预览直到序列匹配。
        if (output.sequence >= this.state.output.sequence) {
            this.setState({ output, bOffline: false });

            // 文本分片不改变成员状态，避免每个分片都重新遍历会话历史。
            const { sequence, busyAgentIds, failedAgentIds } = output;
            const signature = JSON.stringify([sequence, busyAgentIds, failedAgentIds]);

            if (signature !== this.memberSignature) {
                if (this.context.publish) {
                    const status = { sequence, busyAgentIds, failedAgentIds, entries: [] };
                    this.context.publish({ taskId: this.props.task.id, output: status });
                    this.memberSignature = signature;
                }
            }
        }
    }

    public render(): ReactElement {

        const { output, bOffline } = this.state;
        const entries = output.sequence === this.props.task.sequence ? output.entries : [];

        return <section className="live-output" aria-label="实时输出">
            {bOffline && <p role="status">实时输出已断开，等待恢复…</p>}
            {entries.length > 0 && this.props.task.status === 'running' && <p>实时输出 · 仅预览</p>}
            {entries.map(preview)}
        </section>;
    }
}
