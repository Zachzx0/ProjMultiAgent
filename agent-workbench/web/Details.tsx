import { Component, type ChangeEvent, type FormEvent, type ReactElement } from 'react';
import { BookOpenText, Clock3, FileText, History, MessageSquareText, PencilLine, Plus } from 'lucide-react';
import type { TaskEvent, TaskSnapshot } from '../shared/contracts';
import { errorText, formatTime, recordNote } from './api';
import { describeAgent, type CliBinding } from '../shared/cli';
import { Cpu } from 'lucide-react';

function renderBinding(binding: CliBinding): ReactElement {

    const { config, verification } = binding;
    const { provider, model, bPassed, message } = verification;

    return <li key={JSON.stringify([config.id, provider, model])}>
        <span className={bPassed ? 'badge' : 'badge pending'}>{bPassed ? '已验证' : '未通过'}</span>
        <span>{describeAgent(config, verification)}</span>
        <small>{message}</small>
    </li>;
}

interface DetailsProps {
    task: TaskSnapshot;

    onEdit: () => void;

    onSaved: (task: TaskSnapshot) => void;

    onDirty: (bDirty: boolean) => void;

    onBusy: (bBusy: boolean) => void;
}

function renderEvent(event: TaskEvent): ReactElement {

    const bNote = event.kind === 'note';

    return <li className="activity" key={event.sequence}>
        <div className={bNote ? 'bubble purple' : 'bubble'}>
            {bNote ? <MessageSquareText size={16} /> : <FileText size={16} />}
        </div>
        <div className="entry">
            <div className="inline"><strong>{bNote ? '我的笔记' : event.text}</strong>
                <time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
            </div>
            {bNote && <p>{event.text}</p>}
        </div>
    </li>;
}

export class Details extends Component<DetailsProps> {
    public state = { text: '', error: '', bBusy: false };

    private changeNote(event: ChangeEvent<HTMLTextAreaElement>): void {

        const text = event.target.value;
        this.setState({ text });
        this.props.onDirty(text.length > 0);
    }

    private async addNote(event: FormEvent): Promise<void> {

        event.preventDefault();
        const text = this.state.text;

        if (!text.trim()) {
            this.setState({ error: '请填写笔记内容。' });
        } else if (!this.state.bBusy) {
            this.props.onBusy(true);
            this.setState({ bBusy: true, error: '' });

            try {
                const task = await recordNote(this.props.task, text);
                this.setState({ text: '' });
                this.props.onSaved(task);
            } catch (error) {
                this.setState({ error: errorText(error) });
            } finally {
                this.setState({ bBusy: false });
                this.props.onBusy(false);
            }
        }
    }

    public render(): ReactElement {

        const { task } = this.props;
        const { text, bBusy, error } = this.state;

        return <article className="page details">
            <header className="intro">
                <div>
                    <h1>{task.title}</h1>
                    <div className="metadata"><span className="badge">草稿</span>
                        <Clock3 size={14} /> 更新于 {formatTime(task.updatedAt)}
                    </div>
                </div>
                <button type="button" className="secondary" disabled={bBusy} onClick={this.props.onEdit}>
                    <PencilLine size={16} /> 编辑任务
                </button>
            </header>
            <section className="sheet requirement">
                <h2><BookOpenText size={18} /> 需求内容</h2>
                <p>{task.content}</p>
            </section>
            {task.bindings && <section className="sheet bindings">
                <h2><Cpu size={18} />创建时的 CLI 配置</h2>
                <ul>{task.bindings.map(renderBinding)}</ul>
            </section>}
            <section className="sheet timeline">
                <h2><History size={18} /> 会话记录 <small>{task.events.length}</small></h2>
                <form className="note" onSubmit={this.addNote.bind(this)}>
                    <textarea aria-label="任务笔记" value={text} maxLength={4000} disabled={bBusy}
                        onChange={this.changeNote.bind(this)} placeholder="记录想法、决策或后续事项…" required />
                    <button className="primary" disabled={bBusy}><Plus size={16} />添加笔记</button>
                </form>
                {error && <div className="error" role="alert">{error}</div>}
                <ol>{task.events.slice().reverse().map(renderEvent)}</ol>
            </section>
        </article>;
    }
}
