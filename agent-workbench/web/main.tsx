import { Component, createRef, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronRight, PanelLeft, RotateCw } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { errorText, loadTask, loadTasks } from './api';
import { Editor } from './Editor';
import { Sidebar } from './Sidebar';
import { Details } from './Details';
import { SettingsDialog } from './SettingsDialog';
import './style.css';
import { CliManager } from './cli/CliManager';

function emptyTask(): TaskSnapshot {

    return { id: '', title: '', content: '', createdAt: '', updatedAt: '', sequence: 0, events: [] };
}

class Workbench extends Component {
    private readonly feed = new EventSource('/api/events');

    private readonly main = createRef<HTMLElement>();

    private bDirty = false;

    private bBusy = false;

    private bInitialized = false;

    private selection = '';

    private revision = 0;

    public state = {
        tasks: [] as Awaited<ReturnType<typeof loadTasks>>,
        task: emptyTask(),
        error: '',
        bEditing: false,
        bOnline: false,
        bReady: false,
        bSettings: false,
        bCli: false,
        bSidebar: !window.matchMedia('(max-width: 760px)').matches
    };

    public constructor(props: object) {

        super(props);
        this.warn = this.warn.bind(this);
    }

    public componentDidMount(): void {

        this.feed.addEventListener('ready', this.connected.bind(this));
        this.feed.addEventListener('change', this.changed.bind(this));
        this.feed.onerror = this.disconnected.bind(this);
        window.addEventListener('beforeunload', this.warn);
        void this.refresh();
    }

    public componentWillUnmount(): void {

        window.removeEventListener('beforeunload', this.warn);
        this.feed.close();
    }

    private warn(event: BeforeUnloadEvent): void {

        if (this.bDirty) {
            event.preventDefault();
            event.returnValue = true;
        }
    }

    private connected(): void {

        this.setState({ bOnline: true });
        void this.refresh();
    }

    private disconnected(): void {

        this.setState({ bOnline: false });
    }

    private changed(event: MessageEvent): void {

        const { id, sequence } = JSON.parse(event.data);
        let bRefresh = true;

        let bCurrent = this.state.bReady;

        if (bCurrent) {
            bCurrent = id === this.selection;
        }

        if (bCurrent) {
            bRefresh = sequence > this.state.task.sequence;
        }

        if (bRefresh) {
            void this.refresh();
        }
    }

    private async refresh(): Promise<void> {

        const revision = ++this.revision;

        try {
            const tasks = await loadTasks();
            let target = this.selection;

            if (!this.bInitialized) {

                if (tasks.length > 0) {
                    target = tasks[0].id;
                }
            }

            let task = emptyTask();

            if (target) {
                task = await loadTask(target);
            }

            // SSE 通知和用户操作可能交错，只有最新一次读取能替换画面。
            if (revision === this.revision) {
                this.bInitialized = true;
                this.selection = target;
                this.setState({ tasks, task, error: '', bReady: true });
            }
        } catch (error) {

            if (revision === this.revision) {
                this.setState({ error: errorText(error) });
            }
        }
    }

    private setDirty(bDirty: boolean): void {

        this.bDirty = bDirty;
    }

    private setBusy(bBusy: boolean): void {

        this.bBusy = bBusy;
    }

    private mayNavigate(): boolean {

        let bAllowed = !this.bBusy;

        if (bAllowed) {

            if (this.bDirty) {
                bAllowed = window.confirm('尚有未保存的内容。确定放弃这些修改吗？');
            }
        }

        return bAllowed;
    }

    private top(): void {

        const element = this.main.current;

        if (element) {
            element.scrollTop = 0;
        }
    }

    private choose(id: string): void {

        this.hideMobile();

        if (id === this.state.task.id) {
            const field = document.getElementById('title');

            if (field) {
                field.focus();
            }
        } else if (this.mayNavigate()) {
            this.bDirty = false;
            this.bInitialized = true;
            this.selection = id;
            this.setState({ bEditing: false, bReady: false });
            this.top();
            void this.refresh();
        }
    }

    private saved(task: TaskSnapshot): void {

        this.revision++;

        this.bDirty = false;
        this.bInitialized = true;
        this.selection = task.id;

        if (this.isEditor()) {
            this.top();
        }

        this.setState({ task, bEditing: false });
        void this.refresh();
    }

    private toggleEdit(): void {

        if (this.mayNavigate()) {
            this.bDirty = false;
            this.top();
            this.setState({ bEditing: !this.state.bEditing });
        }
    }

    private openSettings(): void {

        this.hideMobile();
        this.setState({ bSettings: true });
    }

    private closeSettings(): void {

        this.setState({ bSettings: false });
    }

    private openCli(): void {

        this.hideMobile();
        this.setState({ bCli: true });
    }

    private closeCli(): void {

        this.setState({ bCli: false });
    }

    private hideMobile(): void {

        if (window.matchMedia('(max-width: 760px)').matches) {
            this.setState({ bSidebar: false });
        }
    }

    private toggleSidebar(): void {

        this.setState({ bSidebar: !this.state.bSidebar });
    }

    private isEditor(): boolean {

        let bDisplay = this.state.bEditing;

        if (!bDisplay) {
            bDisplay = this.state.task.id === '';
        }

        return bDisplay;
    }

    private workspace(): ReactElement {

        const { task, bReady } = this.state;
        const actions = {
            task,
            onSaved: this.saved.bind(this),
            onDirty: this.setDirty.bind(this),
            onBusy: this.setBusy.bind(this)
        };
        let view = <div className="loading" role="status">正在读取本地会话…</div>;

        if (bReady) {

            if (this.isEditor()) {
                view = <Editor key={task.id} {...actions} onCancel={this.toggleEdit.bind(this)} />;
            } else {
                view = <Details key={task.id} {...actions} onEdit={this.toggleEdit.bind(this)} />;
            }
        }

        return view;
    }

    public render(): ReactElement {

        const { bSidebar, bSettings, bOnline, tasks, task, error } = this.state;

        return <div className={bSidebar ? 'app expanded' : 'app'}>
            <Sidebar tasks={tasks} activeId={task.id} choose={this.choose.bind(this)}
                showCli={this.openCli.bind(this)}
                showSettings={this.openSettings.bind(this)} onClose={this.toggleSidebar.bind(this)} />
            {bSidebar && <button className="scrim" aria-label="收起导航" onClick={this.toggleSidebar.bind(this)} />}
            <div className="surface">
                <header className="bar">
                    <button className="icon" aria-label="切换侧栏" aria-expanded={bSidebar} onClick={this.toggleSidebar.bind(this)}>
                        <PanelLeft size={18} />
                    </button>
                    <span className="crumb">工作台</span>
                    <ChevronRight size={14} />
                    <strong>任务会话</strong>
                    <span className={bOnline ? 'status online' : 'status'} role="status">
                        <i />{bOnline ? '本地服务在线' : '正在连接'}
                    </span>
                </header>
                <main ref={this.main}>
                    {error && <div role="alert" className="error global">{error}
                        <button className="secondary" onClick={this.refresh.bind(this)}><RotateCw size={15} />重试</button>
                    </div>}
                    {this.workspace()}
                </main>
            </div>
            {bSettings && <SettingsDialog close={this.closeSettings.bind(this)} showCli={this.openCli.bind(this)} />}
            {this.state.bCli && <CliManager close={this.closeCli.bind(this)} />}
        </div>;
    }
}

const root = document.getElementById('root');

if (root) {
    createRoot(root).render(<Workbench />);
}
