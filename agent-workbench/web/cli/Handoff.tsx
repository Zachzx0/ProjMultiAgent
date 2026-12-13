import { Component, type ChangeEvent, type ReactElement } from 'react';
import { ArrowRightLeft, Play } from 'lucide-react';
import type { CliEntry, CliReceipt } from '../../shared/cli';
import { request } from '../api';
import { modelOptions, post, type Operation, type Run } from './operations';

interface HandoffProps {
    entries: CliEntry[];

    run: Run;

    onPassed: Operation;
}

function step(label: string, index: number): ReactElement {

    return <li key={index}>{label}</li>;
}

export class Handoff extends Component<HandoffProps> {
    public state = {
        author: '',
        reviewer: '',
        receipt: { bPassed: false, message: '', steps: [] } as CliReceipt
    };

    public componentDidMount(): void {

        this.props.run('正在读取上次验收结果…', this.load.bind(this));
    }

    private async load(signal: AbortSignal): Promise<void> {

        const receipt = await request<CliReceipt>('/api/cli/receipt', { signal, cache: 'no-store' });

        if (receipt) {
            this.setState({ receipt });
        }
    }

    private select(event: ChangeEvent<HTMLSelectElement>): void {

        const { name, value } = event.target;
        this.setState({ [name]: value });
    }

    private async pair(signal: AbortSignal): Promise<void> {

        const author = JSON.parse(this.state.author);
        const reviewer = JSON.parse(this.state.reviewer);
        const receipt = await post<CliReceipt>('pair', { author, reviewer }, signal);
        this.setState({ receipt });

        if (receipt.bPassed) {
            await this.props.onPassed(signal);
        }
    }

    private start(): void {

        this.props.run('正在执行交接验收…', this.pair.bind(this));
    }

    private mayStart(): boolean {

        const { author, reviewer } = this.state;
        let bReady = Boolean(author);

        if (bReady) {
            bReady = Boolean(reviewer);
        }

        if (bReady) {
            bReady = JSON.parse(author).id !== JSON.parse(reviewer).id;
        }

        return bReady;
    }

    public render(): ReactElement {

        const { author, reviewer, receipt } = this.state;
        const options: ReactElement[] = [];

        for (const [key, label] of modelOptions(this.props.entries)) {
            options.push(<option key={key} value={key}>{label}</option>);
        }

        return <>
            <h3><ArrowRightLeft size={17} />交接验收</h3>
            <p className="cli-tip">请选择两种 CLI 和不同的底层模型。撰写方需要能恢复指定会话。
                验收会用隔离样例真实调用模型，最多三次，消耗额度。</p>
            <div className="cli-grid">
                <label>撰写模型<select name="author" value={author} onChange={this.select.bind(this)}>
                    <option value="">选择 CLI 与模型</option>{options}
                </select></label>
                <label>复核模型<select name="reviewer" value={reviewer} onChange={this.select.bind(this)}>
                    <option value="">选择 CLI 与模型</option>{options}
                </select></label>
            </div>
            <button className="primary" disabled={!this.mayStart()} onClick={this.start.bind(this)}>
                <Play size={15} />开始验收
            </button>
            {receipt.message && <article className="cli-tool">
                <h3>最近一次验收 <small className={receipt.bPassed ? 'cli-tag ok' : 'cli-tag failed'}>
                    {receipt.bPassed ? '通过' : '未通过'}
                </small></h3>
                <p className="cli-tip">{receipt.message}</p>
                <ol>{receipt.steps.map(step)}</ol>
            </article>}
        </>;
    }
}
