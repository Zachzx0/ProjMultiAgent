import { Component, createRef, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PanelLeft, PencilLine, RotateCw } from 'lucide-react';
import { reminderDuration, type ModelReminder, type TaskSnapshot } from '../shared/contracts';
import { errorText, loadTask, loadTasks } from './api';
import { Editor, isNewTask } from './Editor';
import { recoverDrafts, saveSeparateDraft } from './DraftBackup';
import { Sidebar } from './Sidebar';
import { Details, Members } from './Details';
import { MemberStatusProvider } from './MemberStatus';
import { statusLabel } from './TaskProgress';
import { SettingsDialog } from './SettingsDialog';
import { ModelReminders, ReminderContext } from './ModelReminders';
import './style.css';
import { CliManager } from './cli/CliManager';

function emptyTask(): TaskSnapshot {

    return { id: '', title: '', content: '', createdAt: '', updatedAt: '', sequence: 0, events: [] };
}

class Workbench extends Component {
    private readonly pageTitle = document.title;

    private readonly feed = new EventSource('/api/events');

    private readonly main = createRef<HTMLElement>();

    private readonly recovery = recoverDrafts();

    private bDirty = false;

    private bBusy = false;

    private bInitialized = false;

    private selection = '';

    private revision = 0;

    public state = {
        tasks: [] as Awaited<ReturnType<typeof loadTasks>>,
        reminders: [] as ModelReminder[],
        remaining: [] as Awaited<ReturnType<typeof recoverDrafts>>,
        bCopying: false,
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
        this.feed.addEventListener('reminders', this.reminded.bind(this));
        this.feed.onerror = this.disconnected.bind(this);
        window.addEventListener('beforeunload', this.warn);
        void this.refresh();
    }

    public componentWillUnmount(): void {

        window.removeEventListener('beforeunload', this.warn);
        this.feed.close();
        document.title = this.pageTitle;
    }

    private warn(event: BeforeUnloadEvent): void {

        if (this.bDirty) {
            event.preventDefault();
            event.returnValue = true;
        }
    }

    private connected(): void {

        document.title = this.pageTitle;
        this.setState({ bOnline: true, reminders: [] });
        void this.refresh();
    }

    private reminded(event: MessageEvent<string>): void {

        const reminders: ModelReminder[] = JSON.parse(event.data);
        let prefix = '';

        if (reminders.length > 0) {
            let longest = 0;

            for (const reminder of reminders) {
                longest = Math.max(longest, reminder.minutes);
            }

            prefix = '【' + reminders.length + ' 个模型等待输出 · 最长已满 ' + reminderDuration(longest) + '】';
        }

        document.title = prefix + this.pageTitle;
        this.setState({ reminders });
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
            const remaining = await this.recovery;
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
                if (!this.bInitialized) {
                    this.setState({ remaining });
                }

                this.bInitialized = true;
                this.selection = target;
                let bEditing = this.state.bEditing;

                // 另一页可能已把同一份草稿提交。保留本页仍在填写的编辑器。
                if (this.bDirty) {
                    if (this.state.task.status === 'draft' && task.status !== 'draft') {
                        bEditing = true;
                    }
                }

                this.setState({ tasks, task, bEditing, error: '', bReady: true });
            }
        } catch (error) {

            if (revision === this.revision) {
                this.setState({ error: errorText(error) });
            }
        }
    }

    private async restoreCopy(): Promise<void> {

        const [draft, ...remaining] = this.state.remaining;
        this.setState({ bCopying: true });

        try {
            const task = await saveSeparateDraft(draft);
            this.setState({ remaining });

            if (this.bDirty || this.bBusy) {
                void this.refresh();
            } else {
                this.choose(task.id);
            }
        } catch (error) {
            this.setState({ error: errorText(error) });
        } finally {
            this.setState({ bCopying: false });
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

    private autosaved(task: TaskSnapshot): void {

        if (this.state.bReady) {
            if (this.selection === '' || this.selection === task.id) {
                this.revision++;
                this.selection = task.id;
                this.bInitialized = true;
                this.setState({ task });
                void this.refresh();
            }
        }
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
            bDisplay = isNewTask(this.state.task);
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
                view = <Editor {...actions} onCancel={this.toggleEdit.bind(this)}
                    onAutosaved={this.autosaved.bind(this)} />;
            } else {
                view = <Details key={task.id} {...actions} />;
            }
        }

        return view;
    }

    private heading(): ReactElement {

        const { task, bReady } = this.state;
        let heading = <strong>Agent Workbench</strong>;

        if (bReady) {
            if (!this.isEditor()) {
                heading = <>
                    <h1 title={task.title}>{task.title}</h1>
                    <span className={'stage ' + task.status}>{statusLabel(task)}</span>
                    <div className="tools">
                        <Members key={task.id} choices={task.choices ?? []} />
                        <button type="button" className="icon" title="编辑任务" aria-label="编辑任务"
                            disabled={task.status === 'preparing' || task.status === 'running'} onClick={this.toggleEdit.bind(this)}>
                            <PencilLine size={17} />
                        </button>
                    </div>
                </>;
            }
        }

        return heading;
    }

    public render(): ReactElement {

        const { bSidebar, bSettings, bOnline, tasks, task, error } = this.state;
        const [backup] = this.state.remaining;

        return <ReminderContext value={this.state.reminders}><div className={bSidebar ? 'app expanded' : 'app'}>
            <Sidebar tasks={tasks} activeId={task.id} choose={this.choose.bind(this)}
                showCli={this.openCli.bind(this)}
                showSettings={this.openSettings.bind(this)} onClose={this.toggleSidebar.bind(this)} />
            {bSidebar && <button className="scrim" aria-label="收起导航" onClick={this.toggleSidebar.bind(this)} />}
            <MemberStatusProvider task={task}><div className="surface">
                <header className="bar">
                    <button className="icon" aria-label="切换侧栏" aria-expanded={bSidebar} onClick={this.toggleSidebar.bind(this)}>
                        <PanelLeft size={18} />
                    </button>
                    {this.heading()}
                    <span className={bOnline ? 'status online' : 'status'} role="status">
                        <i /><span>{bOnline ? '本地服务在线' : '正在连接'}</span>
                    </span>
                </header>
                <ModelReminders tasks={tasks} choose={this.choose.bind(this)} />
                <main ref={this.main} className={this.isEditor() ? '' : 'conversation'}>
                    {backup && <div className="global recovery" role="status">
                        <span>关页前的「{backup.form.title || '未命名需求'}」与当前版本不同，已保留本地副本。</span>
                        <button className="secondary" disabled={this.state.bCopying}
                            onClick={this.restoreCopy.bind(this)}>另存为新草稿</button>
                    </div>}
                    {error && <div role="alert" className="error global">{error}
                        <button className="secondary" onClick={this.refresh.bind(this)}><RotateCw size={15} />重试</button>
                    </div>}
                    {this.workspace()}
                </main>
            </div></MemberStatusProvider>
            {bSettings && <SettingsDialog close={this.closeSettings.bind(this)} showCli={this.openCli.bind(this)} />}
            {this.state.bCli && <CliManager close={this.closeCli.bind(this)} />}
        </div></ReminderContext>;
    }
}

const root = document.getElementById('root');

if (root) {
    createRoot(root).render(<Workbench />);
}
