import { Component, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactElement } from 'react';
import { Check, FilePlus2, Keyboard, LayoutTemplate, Save, TriangleAlert } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { autosaveDraft, errorText, loadTask, saveDraft, type DraftForm, type LaunchOptions } from './api';
import { backupDraft } from './DraftBackup';
import { EditRecovery } from './EditRecovery';
import type { CliChoice } from '../shared/cli';
import { Launch } from './Launch';
import { ModelPicker } from './ModelPicker';

interface EditorProps {
    task: TaskSnapshot;

    onSaved: (task: TaskSnapshot) => void;

    onAutosaved: (task: TaskSnapshot) => void;

    onCancel: () => void;

    onDirty: (bDirty: boolean) => void;

    onBusy: (bBusy: boolean) => void;
}

const templates = new Map([
    ['feature', '需求背景\n\n功能描述\n\n验收标准\n'],
    ['fix', '问题描述\n\n复现步骤\n\n预期结果\n\n实际结果\n'],
    ['refactor', '当前实现\n\n重构目标\n\n需要保持的行为\n\n验证方式\n']
]);

function draftFields(task: TaskSnapshot): DraftForm {

    const choices = task.status === 'draft' ? task.choices ?? [] : [];

    return { title: task.title, content: task.content, choices };
}

export function isNewTask(task: TaskSnapshot): boolean {

    let bNew = task.id === '';

    if (!bNew) {
        bNew = task.status === 'draft';
    }

    return bNew;
}

async function persistDraft(id: string, input: DraftForm, sequence: number): Promise<TaskSnapshot> {

    let result: TaskSnapshot;

    try {
        result = await autosaveDraft(id, input, sequence);
    } catch (error) {
        // 服务可能已经落盘但响应丢失。仅在完整表单匹配时接纳回读版本。
        try {
            result = await loadTask(id);
        } catch {
            throw error;
        }

        if (result.status !== 'draft') {
            throw error;
        }

        if (JSON.stringify(draftFields(result)) !== JSON.stringify(input)) {
            throw error;
        }
    }

    return result;
}

export class Editor extends Component<EditorProps> {
    private saved = this.props.task;

    private readonly bNew = isNewTask(this.saved);

    private readonly draftId = this.saved.id || crypto.randomUUID();

    private readonly recovery = new EditRecovery(this.saved);

    private readonly flush = this.autosave.bind(this);

    private readonly hide = this.pageHidden.bind(this);

    private readonly visibility = this.visibilityChanged.bind(this);

    private timer = 0;

    private bMounted = false;

    private bWriting = false;

    private inFlight = draftFields(this.saved);

    private bUnconfirmed = false;

    private bQueued = false;

    private bSubmitting = false;

    private writing = Promise.resolve();

    public state = {
        ...draftFields(this.saved),
        error: '',
        saveError: '',
        status: this.saved.status === 'draft' ? '已自动保存' : '每 5 秒自动保存',
        bBusy: false
    };

    public componentDidMount(): void {

        this.bMounted = true;
        this.timer = window.setInterval(this.flush, 5000);
        window.addEventListener('pagehide', this.hide);
        document.addEventListener('visibilitychange', this.visibility);

        if (!this.bNew) {
            try {
                const form = this.recovery.restore(this.saved);
                this.setState(form, this.restored);
            } catch {
                this.setState({ saveError: '无法读取本地编辑副本，请检查浏览器存储权限。' });
            }
        }
    }

    public componentDidUpdate(): void {

        const task = this.props.task;

        if (this.hasConflict()) {
            if (this.confirmsWrite(task)) {
                // 断线期间 PUT 和回读都可能丢失响应，只推进基线，保留后续输入。
                this.saved = task;
                this.bUnconfirmed = false;
                this.setState({ saveError: '' }, this.checkDirty);
            } else if (!this.hasChanges()) {
                if (task.status === 'draft') {
                    this.saved = task;
                    this.bUnconfirmed = false;
                    this.setState({ ...draftFields(task), status: '已同步最新草稿', saveError: '', error: '' }, this.synced);
                }
            }
        }
    }

    private confirmsWrite(task: TaskSnapshot): boolean {

        let bMatches = this.bUnconfirmed;

        if (bMatches) {
            bMatches = task.id === this.draftId;
        }

        if (bMatches) {
            bMatches = task.status === 'draft';
        }

        if (bMatches) {
            bMatches = task.sequence === this.saved.sequence + 1;
        }

        if (bMatches) {
            bMatches = JSON.stringify(draftFields(task)) === JSON.stringify(this.inFlight);
        }

        return bMatches;
    }

    private synced(): void {

        this.props.onDirty(this.hasChanges());
    }

    public componentWillUnmount(): void {

        this.bMounted = false;
        window.clearInterval(this.timer);
        window.removeEventListener('pagehide', this.hide);
        document.removeEventListener('visibilitychange', this.visibility);

        if (!this.bNew) {
            this.discardRecovery();
        }
    }

    private restored(): void {

        if (this.hasChanges()) {
            this.setState({ status: '已恢复本地副本' });
            this.props.onDirty(true);
        } else {
            this.setState({ status: '每 5 秒保存本地副本' });
        }
    }

    private visibilityChanged(): void {

        if (document.hidden) {
            this.flush();
        }
    }

    private pageHidden(): void {

        if (this.bNew) {
            const { title, content, choices } = this.state;
            const form = { title, content, choices };

            // 写入期间即使用户撤回了修改，也要保留当前表单和在途快照。
            if (this.bWriting || this.bUnconfirmed) {
                backupDraft(this.draftId, this.saved.sequence, form, this.inFlight);
            } else if (this.hasChanges()) {
                backupDraft(this.draftId, this.saved.sequence, form);
            }
        }

        this.flush();
    }

    private hasChanges(): boolean {

        let bDirty = this.state.title !== this.saved.title;

        if (!bDirty) {
            bDirty = this.state.content !== this.saved.content;
        }

        if (!bDirty) {
            bDirty = JSON.stringify(this.state.choices) !== JSON.stringify(draftFields(this.saved).choices);
        }

        return bDirty;
    }

    private hasConflict(): boolean {

        let bConflict = false;

        if (!this.bWriting) {
            if (!this.bSubmitting) {
                bConflict = this.props.task.sequence > this.saved.sequence;
            }
        }

        return bConflict;
    }

    private discardRecovery(): void {

        try {
            this.recovery.clear();
        } catch {
            if (this.bMounted) {
                this.setState({ saveError: '未能清除本地编辑副本，请检查浏览器存储权限。' });
            }
        }
    }

    private autosave(): void {

        let bNeeded = !this.bSubmitting;

        if (bNeeded) {
            this.bQueued = this.bWriting;
            bNeeded = !this.bWriting;
        }

        if (bNeeded) {
            bNeeded = this.hasChanges();
        }

        if (bNeeded) {
            if (!this.bNew) {
                try {
                    this.recovery.save(this.state);
                    this.setState({ status: '已自动保存本地副本', saveError: '' });
                } catch {
                    this.setState({ saveError: '本地副本保存失败，请检查浏览器存储权限和剩余空间。' });
                }
            } else if (!this.hasConflict()) {
                this.writing = this.writeDraft();
            }
        }
    }

    private async writeDraft(): Promise<void> {

        const { title, content, choices } = this.state;
        this.inFlight = { title, content, choices };
        this.bWriting = true;
        this.setState({ status: '正在自动保存…' });

        try {
            const result = await persistDraft(this.draftId, this.inFlight, this.saved.sequence);

            if (this.bMounted) {
                this.saved = result;
                this.bUnconfirmed = false;
                this.props.onAutosaved(result);
                this.setState({ saveError: '' });
            }
        } catch (error) {
            this.bQueued = false;
            this.bUnconfirmed = true;

            if (this.bMounted) {
                this.setState({ saveError: '自动保存失败，5 秒后重试。' + errorText(error) });
            }
        } finally {
            this.bWriting = false;

            if (this.bMounted) {
                this.checkDirty();

                if (this.bQueued) {
                    this.autosave();
                }
            }
        }
    }

    private changeTitle(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ title: event.target.value }, this.checkDirty);
    }

    private changeContent(event: ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ content: event.target.value }, this.checkDirty);
    }

    private changeModels(choices: CliChoice[]): void {

        this.setState({ choices }, this.checkDirty);
    }

    private checkDirty(): void {

        let bDirty = this.bWriting;

        if (!bDirty) {
            bDirty = this.hasChanges();
        }

        let status = '等待自动保存';

        if (!this.bNew) {
            status = '等待保存本地副本';

            if (!bDirty) {
                this.discardRecovery();
                status = '无未保存更改';
            }
        } else if (!bDirty) {
            this.setState({ saveError: '' });
            status = this.saved.id ? '已自动保存' : '每 5 秒自动保存';
        }

        this.setState({ status });
        this.props.onDirty(bDirty);
    }

    private applyTemplate(event: ChangeEvent<HTMLSelectElement>): void {

        const template = templates.get(event.target.value);

        if (template !== undefined) {

            const content = this.state.content.trimEnd();
            const prefix = content ? content + '\n\n' : '';

            if (prefix.length + template.length <= 50000) {
                this.setState({ content: prefix + template }, this.checkDirty);
            } else {
                this.setState({ error: '插入模板后内容会超过 50,000 字。' });
            }
        }
    }

    private shortcut(event: KeyboardEvent<HTMLFormElement>): void {

        if (event.key === 'Enter') {

            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                event.currentTarget.requestSubmit();
            }
        }
    }

    private validationMessage(): string {

        let message = '';

        if (this.state.title.trim() === '') {
            message = '请填写任务名称。';
        } else if (this.state.content.trim() === '') {
            message = '请填写需求内容。';
        }

        return message;
    }

    private submit(event: FormEvent): void {

        event.preventDefault();
        void this.save();
    }

    private async save(options?: LaunchOptions): Promise<void> {

        const reason = this.validationMessage();

        if (reason) {
            this.setState({ error: reason });
        } else if (!this.bSubmitting) {
            this.bSubmitting = true;
            this.props.onBusy(true);
            this.setState({ error: '', bBusy: true });

            try {
                // 自动保存可能已触发 SSE，等写入回执更新版本后再判断冲突。
                await this.writing;

                if (this.props.task.sequence > this.saved.sequence) {
                    throw new Error('任务已在其他页面更新，请先保留自己的修改。');
                }

                const { title, content, choices } = this.state;
                const form = { title: title.trim(), content, choices };
                const result = await saveDraft(this.draftId, form, this.saved.sequence, this.bNew, options);
                this.props.onSaved(result);
            } catch (error) {
                this.setState({ error: errorText(error), bBusy: false });
            } finally {
                this.bSubmitting = false;
                this.props.onBusy(false);
            }
        }
    }

    public render(): ReactElement {

        const { title, content, error, saveError, status, bBusy } = this.state;
        const bNew = this.bNew;
        let message = error || saveError;

        if (this.hasConflict()) {
            message = '任务已在其他页面更新。请先复制自己的修改，再重新打开任务查看最新版本。';
        }

        return <form className="page editor" onSubmit={this.submit.bind(this)} onKeyDown={this.shortcut.bind(this)}>
            <header className="intro">
                <div>
                    <h1>{bNew ? '新建任务' : '编辑任务'}</h1>
                    <p>{bNew ? '每 5 秒自动保存。保存草稿只按需验证模型，提交并执行会发送需求。' : '每 5 秒在浏览器保存副本，点击保存更改后更新任务。'}</p>
                </div>
                <img src="/assets/workflow.svg" alt="" />
            </header>
            {this.saved.execution && <p className="description">修改任务名称或需求内容并保存后，当前执行进度将清空，历史会话仍可查看。</p>}
            <div className="sheet">
                <div className="field">
                    <div className="field-head">
                        <label htmlFor="title">任务名称</label>
                        <span className="counter">{title.length} / 120</span>
                    </div>
                    <input id="title" placeholder="例如，为订单列表增加状态筛选" maxLength={120}
                        value={title} onChange={this.changeTitle.bind(this)} disabled={bBusy} required />
                </div>
                <div className="field">
                    <div className="field-head">
                        <label htmlFor="content">需求内容</label>
                        <span className="template">
                            <LayoutTemplate size={15} /> 插入模板
                            <select value="" aria-label="插入模板" onChange={this.applyTemplate.bind(this)} disabled={bBusy}>
                                <option value="" disabled>选择需求模板</option>
                                <option value="feature">功能开发</option>
                                <option value="fix">问题修复</option>
                                <option value="refactor">代码重构</option>
                            </select>
                        </span>
                    </div>
                    <div className="writing">
                        <textarea id="content" placeholder="可以写下背景、预期效果、约束条件和验收标准…"
                            value={content} maxLength={50000} onChange={this.changeContent.bind(this)} disabled={bBusy} required />
                        <div className="writing-foot">
                            <span role="status"><FilePlus2 size={14} /> {saveError ? '自动保存失败' : status}</span>
                            <span className="counter">{content.length.toLocaleString('zh-CN')} / 50,000</span>
                        </div>
                    </div>
                </div>
                {bNew && <ModelPicker choices={this.state.choices} bDisabled={bBusy} change={this.changeModels.bind(this)} />}
                {message && <div role="alert" className="error"><TriangleAlert size={16} />{message}</div>}
                <footer className="actions">
                    <span className="hint"><Keyboard size={16} /> {bBusy ? '正在处理，请稍候…' : 'Ctrl + Enter 快速保存'}</span>
                    {!bNew && <button type="button" className="secondary" onClick={this.props.onCancel} disabled={bBusy}>取消</button>}
                    <button className={bNew ? 'secondary' : 'primary'} disabled={bBusy}>
                        {bNew ? <Save size={17} /> : <Check size={17} />}
                        {bNew ? '保存草稿' : '保存更改'}
                    </button>
                    {bNew && <Launch key={JSON.stringify(this.state.choices)} choices={this.state.choices} bDisabled={bBusy}
                        label="提交并执行" launch={this.save.bind(this)} />}
                </footer>
            </div>
        </form>;
    }
}
