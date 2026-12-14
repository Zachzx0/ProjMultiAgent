import React from 'react';
import type { CliOverview } from '@workbench/cli';
import type { TaskSnapshot, TaskSummary, LiveOutput } from '@workbench/contracts';
import { taskMembers } from '@workbench/member-status';
import type { WorkbenchProps } from '../api';
import { SettingsPanel } from '../advanced';
import { Launch, describeError, type DraftFields } from './launch';
import { Details, Members } from './details';
import { Configuration } from '../advanced/settings';
import { Icon } from './icons';
import { en, zh } from './messages';
import './style.css';
import './layout.css';

export { en, zh };

interface WorkspaceState {
    tasks: TaskSummary[];

    linked: string[];

    task?: TaskSnapshot;

    catalog: CliOverview;

    output: LiveOutput;

    sidebar: string;

    section: string;

    filter: string;

    error: string;

    serviceError: string;

    progress: string;

    bBusy: boolean;

    bLoading: boolean;

    bOnline: boolean;

    bLinking: boolean;
}

const symbols = ['flow', 'cube', 'feather', 'layers', 'code'];

function activeTask(task: TaskSummary): boolean {

    return    task.status === 'preparing'
          ||  task.status === 'running';
}

function sessionTime(iso: string): string {

    const date = new Date(iso);
    let label = `${date.getMonth() + 1}/${date.getDate()}`;

    if (date.toDateString() === new Date().toDateString()) {
        label = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    }

    return label;
}

function draft(): TaskSnapshot {

    return {
        id: crypto.randomUUID(), title: '', content: '', sequence: 0, status: 'draft',
        events: [], createdAt: '', updatedAt: '',
    };
}

function emptyOutput(): LiveOutput {

    return { sequence: -1, entries: [] };
}

class Workspace extends React.Component<WorkbenchProps, WorkspaceState> {
    public state: WorkspaceState = {
        tasks: [], linked: [], catalog: { entries: [], templates: [] }, output: emptyOutput(),
        progress: 'wbLoading', serviceError: '',
        sidebar: 'auto', section: '', filter: '', error: '', bBusy: false, bLoading: true, bOnline: false, bLinking: false,
    };

    private stop?: () => void;

    private readonly popup = React.createRef<HTMLDialogElement>();

    private readonly side = React.createRef<HTMLElement>();

    private pendingOutput?: LiveOutput;

    private readonly editor = React.createRef<Launch>();

    private generation = 0;

    private bMounted = false;

    private bConnecting = false;

    public componentDidMount(): void {

        this.bMounted = true;
        void this.connect('wbLoading');
    }

    public componentWillUnmount(): void {

        this.bMounted = false;
        this.generation += 1;

        if (this.stop) {
            this.stop();
        }
    }

    public render(): React.ReactElement {

        const { t, sessionId } = this.props;
        const { bOnline, bLoading, error, serviceError, task, catalog, output, sidebar, section } = this.state;
        let view: React.ReactNode = null;
        let popup: React.ReactNode = null;
        let title = t('wbTitle');

        if (task) {
            const props = {
                ...this.props, task, catalog, onSaved: this.saved.bind(this), onBusy: this.busy.bind(this),
            };

            if (task.status === 'draft') {
                view = <div className="wb-content">
                    <div className="wb-page wb-stack">
                        {sessionId && <small>{t('wbPrivacy')}</small>}
                        <SettingsPanel {...this.props} onChange={this.reload.bind(this)} />
                        <Launch key={task.id} ref={this.editor} {...props} onCopy={this.copy.bind(this)} />
                    </div>
                </div>;
            } else {
                title = task.title || t('wbUnnamed');
                view = <Details key={task.id} {...props} output={output} reload={this.reload.bind(this)} />;
            }

            if (section === 'wbRestart') {
                popup = this.restartPrompt();
            } else if (section === 'wbTeam') {
                popup = <Members {...props} output={output} />;
            } else if (section === 'wbBrief') {
                popup = <div className="wb-requirement">{task.content}</div>;
            } else if (section) {
                popup = <div className="awb-advanced">
                    <Configuration key={section} {...this.props} section={section} onChange={this.reload.bind(this)} />
                </div>;
            }
        }

        return <div className="awb wb-workspace">
            <div className="wb-shell" data-sidebar={sidebar} inert={bLoading}>
                {task && this.sidebar()}
                <div className="wb-main">
                    <header className="wb-header">
                        {task && <button className="wb-icon" aria-label={t('wbSidebar')} title={t('wbSidebar')}
                            onClick={this.toggle.bind(this)}><Icon name="panel" /></button>}
                        <h2 title={title}>{title}</h2>
                        {task && task.status !== 'draft' && this.tools(task)}
                        <div className="wb-connection">
                            {task && sessionId && <button className="wb-mobile-link" disabled={this.state.bBusy}
                                onClick={this.openLinks.bind(this)}>{t('wbLink')}</button>}
                            {bOnline && !bLoading && <button className="wb-icon" aria-label={t('wbRefresh')} title={t('wbRefresh')}
                                onClick={this.refresh.bind(this)}><Icon name="refresh" size={16} /></button>}
                            <small role="status" title={this.connectionLabel()} data-online={bOnline && !bLoading}>
                                <span>{this.connectionLabel()}</span>
                            </small>
                            {!bLoading && this.serviceControls()}
                        </div>
                    </header>
                    {(serviceError || error) && <div className="wb-error wb-offline" role="alert">{serviceError || error}</div>}
                    {view}
                </div>
                <dialog className="wb-popup" ref={this.popup} onClose={this.closed.bind(this)} aria-label={section && t(section)}>
                    <div className="wb-popup-heading">
                        <h2>{section && t(section)}</h2>
                        <button className="wb-icon" aria-label={t('wbClose')} onClick={this.close.bind(this)}>
                            <Icon name="close" />
                        </button>
                    </div>
                    {popup}
                </dialog>
            </div>
        </div>;
    }

    private restartReason(): string {

        const { task, tasks, bBusy, bOnline, bLoading } = this.state;
        let reason = '';

        if (    bLoading
            ||  bBusy) {
            reason = 'wbRestartBusy';
        } else if (!bOnline) {
            reason = 'wbOffline';
        } else if (tasks.some(activeTask)) {
            reason = 'wbRestartActive';
        } else if (task) {
            if (activeTask(task)) {
                reason = 'wbRestartActive';
            }
        }

        return reason;
    }

    private serviceControls(): React.ReactElement {

        const { t } = this.props;
        let controls: React.ReactElement;

        if (this.state.bOnline) {
            const reason = this.restartReason();
            const title = t(reason || 'wbRestart');

            controls = <span title={title}>
                <button className="wb-service" aria-label={t('wbRestart')} title={title} disabled={Boolean(reason)}
                    onClick={this.show.bind(this, 'wbRestart')}>{t('wbRestartShort')}</button>
            </span>;
        } else {
            controls = <>
                <button className="wb-service wb-primary" title={t('wbStart')} aria-label={t('wbStart')}
                    onClick={this.connect.bind(this, 'wbStarting')}>{t('wbStartShort')}</button>
                <button className="wb-service" title={t('wbReconnect')}
                    onClick={this.connect.bind(this, 'wbLoading')}>{t('wbReconnect')}</button>
            </>;
        }

        return controls;
    }

    private restartPrompt(): React.ReactElement {

        const { t } = this.props;
        const reason = this.restartReason();

        return <div className="wb-stack">
            <p>{t('wbRestartWarning')}</p>
            {reason && <p role="alert">{t(reason)}</p>}
            <div className="wb-line">
                <button onClick={this.close.bind(this)}>{t('wbCancel')}</button>
                <button className="wb-primary" disabled={Boolean(reason)}
                    onClick={this.confirmRestart.bind(this)}>{t('wbRestartConfirm')}</button>
            </div>
        </div>;
    }

    private confirmRestart(): void {

        if (!this.restartReason()) {
            this.close();
            void this.connect('wbRestarting');
        }
    }

    private tools(task: TaskSnapshot): React.ReactElement {

        const { t } = this.props;
        const count = taskMembers(task).length;

        return <>
            <span className="wb-task-status" data-status={task.status}>{t(`wbStatus_${task.status ?? 'ready'}`)}</span>
            <div className="wb-tools">
                {count > 0 && <button className="wb-icon" aria-label={t('wbTeam')} title={t('wbTeam')}
                    onClick={this.show.bind(this, 'wbTeam')}>
                    <Icon name="members" />{count}<Icon name="more" size={13} />
                </button>}
                <button className="wb-icon" aria-label={t('wbBrief')} title={t('wbBrief')}
                    onClick={this.show.bind(this, 'wbBrief')}><Icon name="note" /></button>
            </div>
        </>;
    }

    private show(section: string): void {

        this.setState({ section }, this.open);
    }

    private open(): void {

        const dialog = this.popup.current;

        if (dialog) {
            dialog.showModal();
        }
    }

    private close(): void {

        const dialog = this.popup.current;

        if (dialog) {
            dialog.close();
        }
    }

    private closed(): void {

        this.setState({ section: '' });
    }

    private toggle(): void {

        const side = this.side.current;

        if (side) {
            this.setState({ sidebar: side.getClientRects().length ? 'closed' : 'open' });
        }
    }

    private openLinks(): void {

        this.setState({ sidebar: 'open', bLinking: true, filter: '' });
    }

    private connectionLabel(): string {

        const { bLoading, bOnline } = this.state;
        let label = bOnline ? 'wbReady' : 'wbOffline';

        if (bLoading) {
            label = this.state.progress;
        }

        return this.props.t(label);
    }

    private sidebar(): React.ReactElement {

        const { sessionId, t } = this.props;
        const { bBusy, filter, bLinking, linked, tasks, task } = this.state;
        const rows = [];
        const query = filter.trim().toLocaleLowerCase();

        for (const item of tasks) {
            if (sessionId) {
                if (linked.includes(item.id) === bLinking) {
                    continue;
                }
            }

            const title = item.title || t('wbUnnamed');

            if (!title.toLocaleLowerCase().includes(query)) {
                continue;
            }

            const status = item.status ?? 'ready';
            const preview = item.preview || '';
            const icon = Number.parseInt(item.id.slice(0, 4), 16) % symbols.length;
            rows.push(<button key={item.id} className="wb-row" disabled={bBusy}
                aria-pressed={Boolean(task && item.id === task.id)} onClick={this.choose.bind(this, item.id)}>
                <span className={'wb-avatar wb-symbol-' + icon}><Icon name={symbols[icon]} size={22} /></span>
                <span className="wb-session">
                    <strong title={title}>{title}</strong>
                    <time dateTime={item.updatedAt}>{sessionTime(item.updatedAt)}</time>
                    <small title={preview}>
                        <span data-status={status}>{t(`wbStatus_${status}`)}</span>
                        {preview && ' · ' + preview}
                    </small>
                </span>
            </button>);
        }

        let heading = 'wbHistory';

        if (sessionId) {
            if (!bLinking) {
                heading = 'wbLinked';
            }
        }

        return <>
            <button className="wb-scrim" tabIndex={-1} onClick={this.toggle.bind(this)} aria-label={t('wbClose')} />
            <aside className="wb-sidebar" ref={this.side}>
                <div className="wb-brand">
                    <Icon name="chat" size={21} />
                    <strong>{t(heading)}</strong>
                    <small>{rows.length}</small>
                    <button className="wb-icon wb-new" title={t('wbNew')} aria-label={t('wbNew')}
                        disabled={bBusy} onClick={this.create.bind(this)}><Icon name="plus" size={19} /></button>
                    <button className="wb-icon wb-close-list" aria-label={t('wbClose')} onClick={this.toggle.bind(this)}>
                        <Icon name="close" />
                    </button>
                </div>
                <label className="wb-search">
                    <Icon name="search" size={16} />
                    <input type="search" value={filter} aria-label={t('wbFind')} placeholder={t('wbFind')}
                        onChange={this.search.bind(this)} />
                </label>
                {sessionId && <button className="wb-link" disabled={bBusy}
                    onClick={this.link.bind(this)}>{t(bLinking ? 'wbCancel' : 'wbLink')}</button>}
                <nav className="wb-list" aria-label={t(heading)}>
                    {rows.length ? rows : <small className="wb-empty">{t('wbEmpty')}</small>}
                </nav>
                <footer className="wb-settings">
                    <button className="wb-icon" onClick={this.show.bind(this, 'wbCli')}>
                        <Icon name="console" />{t('wbCli')}
                    </button>
                    <button className="wb-icon" onClick={this.show.bind(this, 'wbWorkflow')}>
                        <Icon name="sliders" />{t('wbWorkflow')}
                    </button>
                </footer>
            </aside>
        </>;
    }

    private link(): void {

        this.setState({ bLinking: !this.state.bLinking, filter: '' });
    }

    private search(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ filter: event.target.value });
    }

    private busy(bBusy: boolean): void {

        this.setState({ bBusy });
    }

    private create(): void {

        this.generation += 1;
        this.setState({ task: draft(), sidebar: 'auto', filter: '', bLinking: false, output: emptyOutput() });
        this.watch('');
    }

    private copy(fields: DraftFields): void {

        this.generation += 1;
        const task = { ...draft(), ...fields };
        this.setState({ task, filter: '', bLinking: false, output: emptyOutput() }, this.saveCopy);
        this.watch('');
    }

    private saveCopy(): void {

        const editor = this.editor.current;

        if (editor) {
            editor.scheduleSave();
        }
    }

    private async choose(id: string): Promise<void> {

        const { api, sessionId } = this.props;
        this.busy(true);

        try {
            const task = await api.request<TaskSnapshot>(`/api/tasks/${id}`);
            await api.select(sessionId, id);

            if (this.bMounted) {
                this.generation += 1;
                this.setState({ task, sidebar: 'auto', bLinking: false, filter: '', output: emptyOutput() }, this.reload);
                this.watch(id);
            }
        } catch (error) {
            this.setState({ error: describeError(error) });
        } finally {
            this.busy(false);
        }
    }

    private refresh(): void {

        this.setState({ serviceError: '' }, this.reload);
    }

    private async connect(progress: string): Promise<void> {

        if (this.bConnecting) {
            return;
        }

        const { api } = this.props;
        this.bConnecting = true;
        this.generation += 1;
        this.setState({ bLoading: true, progress, error: '', serviceError: '' });

        if (this.stop) {
            this.stop();
            this.stop = undefined;
        }

        try {
            if (progress === 'wbStarting') {
                await api.start();
            } else if (progress === 'wbRestarting') {
                await api.restart();
            }
        } catch (error) {
            // 重启被拒绝时原服务仍可能在线。保留拒绝原因，单独检查连接。
            this.setState({ serviceError: describeError(error) });
        }

        try {
            await api.request('/api/health');
            await this.reload();
        } catch (error) {
            this.offline(describeError(error));
        } finally {
            this.bConnecting = false;
        }
    }

    private async reload(): Promise<void> {

        if (!this.bMounted) {
            return;
        }

        this.generation += 1;
        const token = this.generation;
        const { api, sessionId } = this.props;
        const previous = this.state.task;

        try {
            const [tasks, links, catalog] = await Promise.all([
                api.request<TaskSummary[]>('/api/tasks'), api.links(sessionId), api.request<CliOverview>('/api/cli'),
            ]);
            let task = previous;
            let selected = links.selected;

            if (previous) {
                selected = previous.id;
            } else if (sessionId) {
                if (!links.ids.includes(selected)) {
                    selected = '';
                }
            }

            for (const item of tasks) {
                if (item.id !== selected) {
                    continue;
                }

                let bRead = !previous;

                if (previous) {
                    bRead = previous.sequence !== item.sequence;

                    // 服务重启会清掉内存中的定向对话，任务记录的版本可能不变。
                    if ((previous.chattingAgentIds ?? []).length > 0) {
                        bRead = true;
                    }

                    if (previous.status === 'draft') {
                        if (this.state.bBusy) {
                            bRead = false;
                        }
                    }
                }

                if (bRead) {
                    task = await api.request<TaskSnapshot>(`/api/tasks/${selected}`);
                }

                break;
            }

            if (token === this.generation) {
                const editor = this.editor.current;

                if (editor) {
                    if (editor.hasPendingEdits()) {
                        task = previous;
                    }
                }

                this.setState({
                    tasks, linked: links.ids, catalog, task: task ?? draft(), output: this.outputFor(task),
                    bOnline: true, bLoading: false, error: '',
                });

                if (!this.stop) {
                    this.watch(task ? task.id : '');
                }
            }
        } catch (error) {
            if (token === this.generation) {
                this.offline(describeError(error));
            }
        }
    }

    private saved(task: TaskSnapshot): void {

        if (this.bMounted) {
            const previous = this.state.task;

            if (previous) {
                if (previous.id === task.id) {
                    if (task.sequence >= previous.sequence) {
                        this.generation += 1;
                        this.setState({ task, output: this.outputFor(task) }, this.reload);

                        if (!previous.sequence) {
                            this.watch(task.id);
                        }
                    }
                }
            }
        }
    }

    private watch(id: string): void {

        if (this.stop) {
            this.stop();
        }

        this.pendingOutput = undefined;
        this.stop = this.props.api.watch(id, this.reload.bind(this), this.preview.bind(this, id), this.offline.bind(this));
    }

    private outputFor(task?: TaskSnapshot): LiveOutput {

        let output = this.state.output;

        if (task) {
            if (this.pendingOutput) {
                if (this.pendingOutput.sequence === task.sequence) {
                    output = this.pendingOutput;
                }

                if (this.pendingOutput.sequence <= task.sequence) {
                    this.pendingOutput = undefined;
                }
            }
        }

        return output;
    }

    private preview(id: string, output: LiveOutput): void {

        const { task } = this.state;

        if (task) {
            if (task.id === id) {
                // 实时输出和记录通过两个连接到达，等同一版本的记录就绪再切换。
                if (output.sequence === task.sequence) {
                    this.setState({ output });
                } else if (output.sequence > task.sequence) {
                    this.pendingOutput = output;
                }
            }
        }
    }

    private offline(error: string): void {

        this.setState({ bLoading: false, bOnline: false, error });

        // 手动重连失败也要恢复原任务的监听，让服务稍后上线时能自动刷新。
        if (this.bMounted) {
            if (!this.stop) {
                const { task } = this.state;

                if (task) {
                    this.watch(task.id);
                }
            }
        }
    }
}

export function Workbench(props: WorkbenchProps): React.ReactElement {

    return <Workspace key={props.sessionId} {...props} />;
}
