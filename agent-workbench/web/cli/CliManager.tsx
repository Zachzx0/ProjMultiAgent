import { Component, createRef, type ReactElement, type SyntheticEvent } from 'react';
import { ArrowLeft, LoaderCircle, RefreshCw, SquareTerminal, X } from 'lucide-react';
import type { CliConfig, CliEntry, CliOverview } from '../../shared/cli';
import { errorText, request } from '../api';
import { ModelReminders } from '../ModelReminders';
import { blankConfig, post, type Operation } from './operations';
import { ConfigEditor } from './ConfigEditor';
import { Catalog } from './Catalog';
import { Handoff } from './Handoff';
import './cli.css';

interface ManagerProps {
    close: () => void;
}

function notifyChanges(): void {

    window.dispatchEvent(new Event('cli-change'));
}

export class CliManager extends Component<ManagerProps> {
    private readonly modal = createRef<HTMLDialogElement>();

    private controller = new AbortController();

    private bDirty = false;

    private bBusy = false;

    public state = {
        overview: { entries: [], templates: [] } as CliOverview,
        draft: blankConfig(),
        page: 'catalog',
        error: '',
        notice: '',
        progress: '',
        bLoaded: false,
        bCancellable: false
    };

    public componentDidMount(): void {

        const dialog = this.modal.current;

        if (dialog) {
            dialog.showModal();
        }

        this.refresh();
    }

    public componentWillUnmount(): void {

        this.controller.abort();
    }

    private async run(progress: string, operation: Operation, bCancellable = true): Promise<void> {

        if (this.bBusy) {
            return;
        }

        this.bBusy = true;
        this.controller = new AbortController();
        const { signal } = this.controller;
        this.setState({ progress, bCancellable, error: '', notice: '' });

        try {
            await operation(signal);
        } catch (error) {
            let message = errorText(error);

            if (signal.aborted) {
                message = '已中断操作。已完成的检查和验证结果仍会保留。';
            }

            this.setState({ error: message });
        } finally {
            this.bBusy = false;
            this.setState({ progress: '', bCancellable: false });
        }
    }

    private abort(): void {

        this.controller.abort();
    }

    private status(progress: string): void {

        this.setState({ progress });
    }

    private report(notice: string): void {

        this.setState({ notice });
    }

    private async load(bScan: boolean, signal: AbortSignal): Promise<void> {

        let overview: CliOverview;

        if (bScan) {
            overview = await post('scan', {}, signal);
            this.report('本机扫描完成，共有 ' + overview.entries.length + ' 个 CLI。');
        } else {
            overview = await request('/api/cli', { cache: 'no-store', signal });
        }

        this.setState({ overview, bLoaded: true });

        if (bScan) {
            notifyChanges();
        }
    }

    private refresh(): void {

        void this.run('正在读取 CLI 配置…', this.load.bind(this, false));
    }

    private scan(): void {

        void this.run('正在扫描本机并检查 CLI…', this.load.bind(this, true));
    }

    private updated(entry: CliEntry): void {

        this.setState(this.replace.bind(this, entry));
        notifyChanges();
    }

    private replace(entry: CliEntry, state: typeof this.state): Partial<typeof this.state> {

        const entries = [...state.overview.entries];
        let index = 0;

        while (index < entries.length) {
            if (entries[index].config.id === entry.config.id) {
                break;
            }

            index++;
        }

        entries[index] = entry;

        return { overview: { ...state.overview, entries } };
    }

    private async remove(config: CliConfig, signal: AbortSignal): Promise<void> {

        const { id, revision } = config;
        await post('remove', { id, revision }, signal);
        const { overview } = this.state;
        const entries: CliEntry[] = [];

        for (const item of overview.entries) {
            if (item.config.id !== id) {
                entries.push(item);
            }
        }

        this.setState({ overview: { ...overview, entries }, notice: '已删除 ' + config.name + ' 的配置。' });
        notifyChanges();
    }

    private confirmRemove(config: CliConfig): void {

        if (window.confirm('确定删除「' + config.name + '」的配置和验证记录吗？本机程序会保留。')) {
            void this.run('正在删除配置…', this.remove.bind(this, config), false);
        }
    }

    private async save(config: CliConfig, signal: AbortSignal): Promise<void> {

        const entry = await post<CliEntry>('save', config, signal);
        this.updated(entry);
        this.bDirty = false;
        this.setState({ page: 'catalog', notice: '已保存 ' + entry.config.name + '。' });
    }

    private submit(config: CliConfig): void {

        void this.run('正在保存配置…', this.save.bind(this, config), false);
    }

    private markDirty(): void {

        this.bDirty = true;
    }

    private edit(draft: CliConfig): void {

        this.setState({ page: 'edit', draft, error: '', notice: '' });
    }

    private handoff(): void {

        this.setState({ page: 'handoff', error: '', notice: '' });
    }

    private async syncHandoff(signal: AbortSignal): Promise<void> {

        await this.load(false, signal);
        notifyChanges();
    }

    private navigate(bClose: boolean): void {

        let bLeave = !this.bBusy;

        if (bLeave) {
            if (this.bDirty) {
                bLeave = window.confirm('确定放弃未保存的 CLI 配置吗？');
            }
        }

        if (bLeave) {
            this.bDirty = false;

            if (bClose) {
                this.props.close();
            } else {
                this.setState({ page: 'catalog', error: '', notice: '' });
            }
        }
    }

    private cancel(event: SyntheticEvent): void {

        event.preventDefault();
        this.navigate(this.state.page === 'catalog');
    }

    private content(): ReactElement {

        const { page, overview, draft, bLoaded } = this.state;
        const { entries, templates } = overview;
        const run = this.run.bind(this);
        let content = <></>;

        if (page === 'edit') {
            content = <ConfigEditor config={draft} entries={entries} templates={templates} run={run}
                dirty={this.markDirty.bind(this)} submit={this.submit.bind(this)} back={this.navigate.bind(this, false)} />;
        } else if (page === 'handoff') {
            content = <Handoff entries={entries} run={run} onPassed={this.syncHandoff.bind(this)} />;
        } else if (bLoaded) {
            content = <Catalog entries={entries} run={run} scan={this.scan.bind(this)} edit={this.edit.bind(this)}
                remove={this.confirmRemove.bind(this)} updated={this.updated.bind(this)} handoff={this.handoff.bind(this)}
                status={this.status.bind(this)} report={this.report.bind(this)} />;
        }

        return content;
    }

    public render(): ReactElement {

        const { page, notice, error, progress, bCancellable } = this.state;
        const bBusy = !!progress;

        return <dialog className="cli" ref={this.modal} aria-labelledby="cli-title" onCancel={this.cancel.bind(this)}>
            <header className="cli-head">
                {page !== 'catalog' && <button className="icon" disabled={bBusy} aria-label="返回 CLI 列表"
                    onClick={this.navigate.bind(this, false)}><ArrowLeft size={18} /></button>}
                <h2 id="cli-title"><SquareTerminal size={21} />CLI 管理</h2>
                {page === 'catalog' && <button className="icon" title="刷新列表" aria-label="刷新列表"
                    disabled={bBusy} onClick={this.refresh.bind(this)}><RefreshCw size={16} /></button>}
                <button className="icon" disabled={bBusy} aria-label="关闭 CLI 管理"
                    onClick={this.navigate.bind(this, true)}><X size={19} /></button>
            </header>
            <ModelReminders />
            {bBusy && <div className="cli-feedback" role="status">
                <LoaderCircle className="cli-spin" size={16} />{progress}
                {bCancellable && <button className="secondary" onClick={this.abort.bind(this)}>中断</button>}
            </div>}
            {error && <div className="cli-feedback cli-error" role="alert">{error}</div>}
            {notice && <div className="cli-feedback" role="status">{notice}</div>}
            <div className="cli-body" key={page}>
                <fieldset disabled={bBusy}>{this.content()}</fieldset>
            </div>
        </dialog>;
    }
}
