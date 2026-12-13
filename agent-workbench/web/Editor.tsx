import { Component, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactElement } from 'react';
import { Check, FilePlus2, Keyboard, LayoutTemplate, Save, TriangleAlert } from 'lucide-react';
import type { TaskSnapshot } from '../shared/contracts';
import { errorText, saveDraft } from './api';
import type { CliChoice } from '../shared/cli';
import { ModelPicker } from './ModelPicker';

interface EditorProps {
    task: TaskSnapshot;

    onSaved: (task: TaskSnapshot) => void;

    onCancel: () => void;

    onDirty: (bDirty: boolean) => void;

    onBusy: (bBusy: boolean) => void;
}

const templates = new Map([
    ['feature', '需求背景\n\n功能描述\n\n验收标准\n'],
    ['fix', '问题描述\n\n复现步骤\n\n预期结果\n\n实际结果\n'],
    ['refactor', '当前实现\n\n重构目标\n\n需要保持的行为\n\n验证方式\n']
]);

export class Editor extends Component<EditorProps> {
    private readonly initial = this.props.task;

    public state = {
        title: this.initial.title,
        content: this.initial.content,
        choices: [] as CliChoice[],
        error: '',
        bBusy: false
    };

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

        let bDirty = this.state.title !== this.initial.title;

        if (!bDirty) {
            bDirty = this.state.content !== this.initial.content;
        }

        if (!bDirty) {
            bDirty = this.state.choices.length > 0;
        }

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
        } else if (this.initial.sequence !== this.props.task.sequence) {
            message = '任务已在其他页面更新。请保留自己的修改，取消编辑后查看最新版本。';
        }

        return message;
    }

    private async submit(event: FormEvent): Promise<void> {

        event.preventDefault();
        const reason = this.validationMessage();

        if (reason) {
            this.setState({ error: reason });
        } else if (!this.state.bBusy) {
            this.props.onBusy(true);
            this.setState({ error: '', bBusy: true });

            try {
                const result = await saveDraft(this.initial, {
                    title: this.state.title.trim(),
                    content: this.state.content
                }, this.state.choices);

                this.props.onSaved(result);
            } catch (error) {
                this.setState({ error: errorText(error), bBusy: false });
            } finally {
                this.props.onBusy(false);
            }
        }
    }

    public render(): ReactElement {

        const { title, content, error, bBusy } = this.state;
        const bNew = this.initial.id === '';

        return <form className="page editor" onSubmit={this.submit.bind(this)} onKeyDown={this.shortcut.bind(this)}>
            <header className="intro">
                <div>
                    <h1>{bNew ? '新建任务' : '编辑任务'}</h1>
                    <p>描述任务目标与需求，保存为本地草稿。</p>
                </div>
                <img src="/assets/workflow.svg" alt="" />
            </header>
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
                            <span><FilePlus2 size={14} /> 纯文本</span>
                            <span className="counter">{content.length.toLocaleString('zh-CN')} / 50,000</span>
                        </div>
                    </div>
                </div>
                {bNew && <ModelPicker choices={this.state.choices} bDisabled={bBusy} change={this.changeModels.bind(this)} />}
                {error && <div role="alert" className="error"><TriangleAlert size={16} />{error}</div>}
                <footer className="actions">
                    <span className="hint"><Keyboard size={16} /> {bBusy ? '正在处理，请稍候…' : 'Ctrl + Enter 快速保存'}</span>
                    {!bNew && <button type="button" className="secondary" onClick={this.props.onCancel} disabled={bBusy}>取消</button>}
                    <button className="primary" disabled={bBusy}>
                        {bNew ? <Save size={17} /> : <Check size={17} />}
                        {bNew ? '保存草稿' : '保存更改'}
                    </button>
                </footer>
            </div>
        </form>;
    }
}
