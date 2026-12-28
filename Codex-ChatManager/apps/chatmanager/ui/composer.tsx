import { Component, createRef, type ChangeEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Check, ListPlus, Pin, Play, SlidersHorizontal, Square } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { Requirement, Session } from '../../../packages/chatmanager/records';
import type { Controls } from './controls';
import { currentTurn } from '../../../packages/chatmanager/work';
import { actionName } from '../../../packages/chatmanager/project';
import { toolName } from './board';

export interface ChatProps extends Controls {
  book: Requirement;

  node: Session;

  bReadOnly: boolean;
}

interface ComposerState {
  text: string;

  error: string;

  bSaving: boolean;

  bSending: boolean;

  bConflict: boolean;
}

export class Composer extends Component<ChatProps, ComposerState> {
  public override state: ComposerState = {
    text: this.props.snapshot.library.draft.text, bSaving: false, bSending: false, bConflict: false, error: '',
  };

  private readonly input = createRef<HTMLTextAreaElement>();

  private text = this.state.text;

  private version = this.props.snapshot.library.draft.version;

  private pending = Promise.resolve();

  private bWriting = false;

  private bConflict = false;

  private bSending = false;

  public override componentDidUpdate() {

    const next = this.props.snapshot.library.draft;

    if (next.version > this.version) {
      if (!this.bWriting) {
        if (!this.bConflict) {
          if (!this.bSending) {
            this.acceptRemote();
          }
        }
      }
    }
  }

  public append(value: string) {

    const prefix = this.text ? this.text + '\n' : '';
    this.edit(prefix + value);

    if (this.input.current) {
      this.input.current.focus();
    }
  }

  public async flush() {

    await this.pending;

    if (this.bConflict) {
      throw new Error('请先处理输入草稿冲突。');
    }
  }

  public override render() {

    const { bSaving, bSending, bConflict, error, text } = this.state;
    const { node, book, snapshot, bReadOnly, open } = this.props;
    let bDisabled = bReadOnly;

    if (bSending) {
      bDisabled = true;
    }

    let bSendBlocked = bDisabled;

    const active = currentTurn(node.turns);
    const last = node.turns.at(-1);
    const run = (node.runs ?? []).at(-1);
    const title = toolName(node.profile);
    let report;
    let evidence;
    let receipt;

    if (last) {
      const queries = last.inspections ?? [];

      if (queries.length) {
        evidence = <details className="cm-query-trace">
          <summary>本轮查询了 {queries.length} 项项目资料</summary>
          <pre>{queries.join('\n')}</pre>
        </details>;
      }
    }

    if (run) {
      if (run.status === '运行中') {
        bSendBlocked = true;
      }

      receipt = <button className="bare cm-receipt" disabled={bReadOnly}
        onClick={open.bind(null, 'project', { book, node, target: 'runs' })}>
        {actionName(run.action)} · {run.status}　查看运行记录</button>;
    }

    if (active) {
      bSendBlocked = true;
      report = <div className="cm-running" role="status">
        <i/>{active.code} {active.profile.tool} · {active.status}
        <button className="bare" disabled={active.status === '正在暂停'} onClick={this.stop.bind(this, active.id)}>
          <Square/>停止</button>
      </div>;
    } else if (last) {
      if (!last.code) {
        if (last.status !== '完成') {
          report = <div className="cm-warning">{last.status} · {last.summary}
            {last.status === '待核对' && <button onClick={this.acknowledge.bind(this, last.id)}>已核对原调用</button>}
          </div>;
        }
      }
    }

    if (!text.trim()) {
      bSendBlocked = true;
    }

    if (bConflict) {
      bSendBlocked = true;
    }

    let label = bSaving ? '正在保存…' : '草稿已保存';
    let confirm;

    if (bReadOnly) {
      label = '只读';
    } else if (node.stage === '计划') {
      const bNoTask = !node.plan.tasks.length;
      confirm = <>
        <button disabled={bNoTask} title="只确认版本，不派发" onClick={open.bind(null, 'confirm', { book, node })}>
          <Check/>确认计划</button>
        {!snapshot.project.bStandalone && <button className="primary" disabled={bNoTask}
          onClick={open.bind(null, 'execute', { book, node })}><Play/>执行</button>}
      </>;
    } else if (node.stage === '执行') {
      if (!snapshot.project.bStandalone) {
        confirm = <button className="primary" disabled={node.activity === '运行中'}
          onClick={open.bind(null, 'launch', { book, node })}><Play/>开始执行</button>;
      }
    }

    return <div className="cm-compose" data-tool={node.profile ? node.profile.tool : 'local'}>
      {evidence}
      {receipt}
      {report}
      {error && <div role="alert" className="cm-warning">{error}</div>}
      {bConflict && <div className="cm-warning">
        另一端的草稿　{snapshot.library.draft.text || '空'}
        <div className="line">
          <button onClick={this.keepLocal.bind(this)}>保留我的</button>
          <button onClick={this.acceptRemote.bind(this)}>使用另一端</button>
        </div>
      </div>}
      <textarea aria-label="会话消息输入" value={text} rows={3} maxLength={16000} disabled={bDisabled}
        placeholder={bReadOnly ? '当前会话只读' : '输入消息，Enter 发送，Shift + Enter 换行'}
        onChange={this.type.bind(this)} onKeyDown={this.key.bind(this)}/>
      <div className="actions">
        <button className="bare" title="记录结论" disabled={bDisabled} onClick={this.append.bind(this, '结论：')}><Pin/>结论</button>
        <button className="bare" title="添加建议清单" disabled={bDisabled}
          onClick={this.append.bind(this, '1. \n2. \n3. ')}><ListPlus/>建议</button>
        <span className="spacer"/>
        {!bConflict && <small>{label}</small>}
        <button className="cm-model" title={title} aria-label="选择模型" disabled={bDisabled}
          onClick={open.bind(null, 'profile', { book, node })}><SlidersHorizontal/><span>{title}</span></button>
        <button className="primary" disabled={bSendBlocked} onClick={this.send.bind(this)}>发送<ArrowUp/></button>
        {confirm}
      </div>
    </div>;
  }

  private key(event: KeyboardEvent<HTMLTextAreaElement>) {

    if (event.key === 'Enter') {
      if (!event.nativeEvent.isComposing) {
        if (!event.shiftKey) {
          event.preventDefault();
          void this.send();
        }
      }
    }
  }

  private type(event: ChangeEvent<HTMLTextAreaElement>) {

    this.edit(event.target.value);
  }

  private edit(text: string) {

    if (!this.props.bReadOnly) {
      this.text = text;
      this.setState({ text });

      if (!this.bWriting) {
        if (!this.bConflict) {
          this.pending = this.save();
        }
      }
    }
  }

  private async save() {

    const { node, book, call } = this.props;
    this.bWriting = true;
    this.setState({ bSaving: true, error: '' });

    try {
      let submitted;

      do {
        submitted = this.text;
        await call({
          op: 'draft', id: crypto.randomUUID(), requirement: book.id, session: node.id,
          text: submitted, version: this.version,
        });
        this.version += 1;
      } while (submitted !== this.text);
    } catch (error) {
      this.bConflict = true;
      this.setState({ bConflict: true, error: errorText(error) });
    } finally {
      this.bWriting = false;
      this.setState({ bSaving: false });
    }
  }

  private keepLocal() {

    this.version = this.props.snapshot.library.draft.version;
    this.bConflict = false;
    this.setState({ bConflict: false });
    this.pending = this.save();
  }

  private acceptRemote() {

    const draft = this.props.snapshot.library.draft;
    this.text = draft.text;
    this.version = draft.version;
    this.bConflict = false;
    this.setState({ text: this.text, error: '', bConflict: false });
  }

  private async stop(target: string) {

    await this.manageTurn('stop', target);
  }

  private async acknowledge(target: string) {

    await this.manageTurn('acknowledge', target);
  }

  private async manageTurn(action: string, target: string) {

    const { book, node, call } = this.props;

    try {
      await call({
        op: 'change', action, target, id: crypto.randomUUID(), requirement: book.id, version: book.version,
        session: node.id,
      });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private canSend() {

    let bReady = !this.bSending;

    if (this.props.bReadOnly) {
      bReady = false;
    } else if (currentTurn(this.props.node.turns)) {
      bReady = false;
    }

    return bReady;
  }

  private async send() {

    const { book, node, call } = this.props;
    const text = this.text.trim();

    if (this.canSend()) {
      if (text) {
        this.bSending = true;
        this.setState({ bSending: true, error: '' });

        try {
          await this.flush();
          await call({
            op: 'change', id: crypto.randomUUID(), action: node.profile ? 'ask' : 'send', requirement: book.id, version: book.version,
            session: node.id, text, draftVersion: this.version,
          });
          this.version += 1;
          this.text = '';
          this.setState({ text: '' });
        } catch (error) {
          this.setState({ error: errorText(error) });
        } finally {
          this.bSending = false;
          this.setState({ bSending: false });
        }
      }
    }
  }
}
