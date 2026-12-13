import { Component, type ChangeEvent, type ReactElement } from 'react';
import { FileText, Inbox, Plus, Search, Settings2, SquareTerminal, X } from 'lucide-react';
import type { TaskSummary } from '../shared/contracts';
import { formatTime } from './api';

interface SidebarProps {
    tasks: TaskSummary[];

    activeId: string;

    choose: (id: string) => void;

    showSettings: () => void;

    showCli: () => void;

    onClose: () => void;
}

export class Sidebar extends Component<SidebarProps> {
    public state = { query: '' };

    private search(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ query: event.target.value });
    }

    private matches(task: TaskSummary): boolean {

        return task.title.toLowerCase().includes(this.state.query.trim().toLowerCase());
    }

    private item(task: TaskSummary): ReactElement {

        const bActive = task.id === this.props.activeId;

        return <li key={task.id}>
            <button className="session" aria-current={bActive} onClick={this.props.choose.bind(null, task.id)}>
                <FileText size={17} />
                <span>
                    <strong title={task.title}>{task.title}</strong>
                    <small>草稿 · {formatTime(task.updatedAt)}</small>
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
                <img src="/assets/mark.svg" width="35" height="35" alt="" /> Agent Workbench
                <button className="icon mobile" aria-label="关闭侧栏" onClick={this.props.onClose}><X size={18} /></button>
            </div>
            <button className="primary new-task" onClick={this.start.bind(this)}><Plus size={18} />新建任务</button>
            <div className="search">
                <Search size={16} />
                <input aria-label="搜索任务" type="search" placeholder="搜索任务" value={this.state.query}
                    onChange={this.search.bind(this)} />
            </div>
            <div className="caption">任务会话 <small>{visible.length}</small></div>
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
