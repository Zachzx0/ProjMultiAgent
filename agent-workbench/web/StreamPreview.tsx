import { Component, type ReactElement } from 'react';
import type { LiveOutput, OutputEntry, TaskSnapshot } from '../shared/contracts';

function preview(entry: OutputEntry, index: number): ReactElement {

    return <div key={index}><strong>{entry.name}</strong><pre>{entry.text}</pre></div>;
}

export class StreamPreview extends Component<{ task: TaskSnapshot }> {
    private stream?: EventSource;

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
        }
    }

    public render(): ReactElement {

        const { output, bOffline } = this.state;
        const entries = output.sequence === this.props.task.sequence ? output.entries : [];

        return <section className="live-output" aria-label="实时输出">
            {bOffline && <p role="status">实时输出已断开，等待恢复…</p>}
            {entries.length > 0 && <><p>实时输出 · 仅预览</p>{entries.map(preview)}</>}
        </section>;
    }
}
