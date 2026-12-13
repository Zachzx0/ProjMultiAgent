import { Component, type ChangeEvent, type ReactElement } from 'react';
import {
    Blocks, Box, CodeXml, Compass, Feather, Inbox, Layers, MessagesSquare, Orbit, Plus,
    Search, Settings2, SquareTerminal, Workflow, X
} from 'lucide-react';
import type { TaskSummary } from '../shared/contracts';
import { formatTime } from './api';
import { statusLabel } from './TaskProgress';

interface SidebarProps {
    tasks: TaskSummary[];

    activeId: string;

    choose: (id: string) => void;

    showSettings: () => void;

    showCli: () => void;

    onClose: () => void;
}

const symbols = [Layers, Box, Compass, Orbit, CodeXml, Feather, Workflow, Blocks];

function sessionTime(iso: string): string {

    const date = new Date(iso);
    const now = new Date();
    let label = formatTime(iso);

    if (date.toDateString() !== now.toDateString()) {
        now.setDate(now.getDate() - 1);
        label = date.toDateString() === now.toDateString() ? '昨天' : (date.getMonth() + 1) + '/' + date.getDate();
    }

    return label;
}

export class Sidebar extends Component<SidebarProps> {
    public state = { query: '' };

    private search(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ query: event.target.value });
    }

    private matches(task: TaskSummary): boolean {

        const title = task.title.trim() || '未命名需求';

        return title.toLowerCase().includes(this.state.query.trim().toLowerCase());
    }

    private item(task: TaskSummary): ReactElement {

        const bActive = task.id === this.props.activeId;
        const title = task.title.trim() || '未命名需求';
        const index = parseInt(task.id.slice(0, 4), 16) % symbols.length;
        const SymbolIcon = symbols[index];
        const status = statusLabel(task);
        const preview = task.preview || status;
        const bShowStatus = task.status !== 'ready' && task.status !== undefined;

        return <li key={task.id}>
            <button className="session" aria-current={bActive} onClick={this.props.choose.bind(null, task.id)}>
                <span className={'session-icon tone-' + index}><SymbolIcon size={23} strokeWidth={1.8} /></span>
                <span className="session-line">
                    <strong title={title}>{title}</strong>
                    <time dateTime={task.updatedAt} title={formatTime(task.updatedAt)}>{sessionTime(task.updatedAt)}</time>
                    <small>
                        {bShowStatus && preview !== status && <span className={'stage ' + task.status}>{status} · </span>}
                        {preview}
                    </small>
                </span>
            </button>
        </li>;
    }

    private start(): void {

        this.setState({ query: '' });
        this.props.choose('');
    }

    public render(): ReactElement {

        const visible = this.props.tasks.filter(this.matches.bind(this));
        const bSearching = this.state.query.trim().length > 0;

        return <aside>
            <div className="brand">
                <MessagesSquare size={21} /> 任务会话
                <small>{visible.length}</small>
                <button className="new-task" onClick={this.start.bind(this)} title="新建任务" aria-label="新建任务">
                    <Plus size={19} />
                </button>
                <button className="icon mobile" aria-label="关闭侧栏" onClick={this.props.onClose}><X size={18} /></button>
            </div>
            <div className="search">
                <Search size={16} />
                <input aria-label="搜索任务" type="search" placeholder="搜索会话" value={this.state.query}
                    onChange={this.search.bind(this)} />
            </div>
            <nav aria-label="任务会话">
                {visible.length === 0 && <div className="empty">
                    <Inbox size={29} strokeWidth={1.4} />
                    <strong>{bSearching ? '没有匹配的任务' : '暂无任务会话'}</strong>
                    <span>{bSearching ? '试试其他关键词' : '保存草稿后会显示在这里'}</span>
                </div>}
                <ul>{visible.map(this.item.bind(this))}</ul>
            </nav>
            <footer>
                <button className="settings" onClick={this.props.showCli}><SquareTerminal size={18} />CLI 管理</button>
                <button className="settings" onClick={this.props.showSettings}><Settings2 size={18} />工作流设置</button>
            </footer>
        </aside>;
    }
}
