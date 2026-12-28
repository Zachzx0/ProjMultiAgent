import { Component, createRef, type MouseEvent, type ReactNode } from 'react';
import {
  ArrowUpRight, ChevronRight, CornerUpLeft, FolderGit2, Layers, ListChecks, MoreHorizontal, Plus,
  Power, Send, Settings2, X,
} from 'lucide-react';
import { lineage, matchesId, stateOf, type Message, type Task } from '../../../packages/chatmanager/records';
import { Composer, type ChatProps } from './composer';
import { QueuePanel } from './board';
import { dateText, sessionClass, trimmedSelection } from './controls';

interface ConversationProps extends ChatProps {
  anchor: string;

  host: string;
}

interface Menu {
  target: string;

  text: string;

  left: number;

  top: number;

  bOpen: boolean;
}

function isPoint(item: Message) {

  return ['消息', '结论', '共享结论'].includes(item.kind);
}

export class Conversation extends Component<ConversationProps, Menu> {
  public override state: Menu = { target: '', text: '', left: 0, top: 0, bOpen: false };

  private readonly composer = createRef<Composer>();

  private readonly feed = createRef<HTMLDivElement>();

  private bAtEnd = true;

  public override componentDidMount() {

    this.scroll();
  }

  public override componentDidUpdate(previous: ConversationProps) {

    if (previous.anchor !== this.props.anchor) {
      this.scroll();
    } else if (previous.node.messages.length !== this.props.node.messages.length) {
      const latest = this.props.node.messages.at(-1);

      if (latest) {
        if (latest.author === this.props.host) {
          this.bAtEnd = true;
        }
      }

      if (this.bAtEnd) {
        this.toEnd();
      }
    }
  }

  public async flush() {

    if (this.composer.current) {
      await this.composer.current.flush();
    }
  }

  public override render() {

    const { book, node, open, navigate } = this.props;
    const { bStandalone } = this.props.snapshot.project;
    const toggle = node.bEnabled ? 'disable' : 'enable';
    const label = node.bEnabled ? '禁用会话' : '启用会话';
    let mode = node.stage === '计划' ? '任务草稿' : '会话要点';

    if (node.stage === '执行') {
      mode = '执行队列';
    }

    const parent = book.sessions.find(matchesId.bind(null, node.parent));
    let origin;
    let hint = '选中消息文字，右键新建讨论。';

    if (node.stage === '讨论') {
      hint = '选中消息文字，右键生成计划。';
    } else if (node.stage === '执行') {
      hint = '升级为目录项目后可启动任务。';

      if (!bStandalone) {
        hint = '点击任务核对写入和验收。编译、测试或提交请打开「项目代码与 Git」。';
      }
    }

    if (parent) {
      origin = <button className="bare" onClick={navigate.bind(null, book.id, parent.id, '')}>
        <CornerUpLeft/> {parent.name}</button>;
    }

    let welcome = '消息仅在本机记录。选择模型后即可开始对话。';

    if (node.profile) {
      welcome = '可以直接问当前项目的代码和 Git 状态，模型会按需查询。';

      if (bStandalone) {
        welcome = '可以和模型讨论需求、整理计划。独立项目未关联本机目录。';
      }
    }

    return <div className="cm-conversation" onClick={this.hideMenu.bind(this)}>
      <div className="cm-heading">
        <div className="line">
          <h1>{node.name}</h1>
          <button title="本地上下文" className="bare"
            onClick={open.bind(null, 'context', { book, node, cite: this.cite.bind(this) })}><Layers/></button>
          <button title="会话设置" className="bare" onClick={open.bind(null, 'rename', { book, node })}><Settings2/></button>
          <button title={label} className="bare" onClick={open.bind(null, toggle, { book, node })}><Power/></button>
          <em className={sessionClass(node.stage)}>{node.stage}</em>
          <span className="spacer"/>
          {!bStandalone && <button title="项目代码与 Git" aria-label="项目代码与 Git" className="bare cm-project-link"
            disabled={this.props.bReadOnly} onClick={open.bind(null, 'project', { book, node, cite: this.cite.bind(this) })}>
            <FolderGit2/><span>项目代码与 Git</span></button>}
          <button className="cm-panel-toggle" onClick={this.togglePanel.bind(this)}><ListChecks/>{mode}</button>
        </div>
        <div className="line cm-source">{origin}<small>{hint}</small></div>
      </div>
      <div className="cm-split" data-open={this.state.bOpen}>
        <section className="cm-discussion">
          <div role="log" aria-label="会话记录" className="cm-feed" ref={this.feed} onScroll={this.track.bind(this)}>
            <div className="cm-start">{dateText(node.created)}　·　#{node.id.slice(0, 8)}</div>
            {book.description && <article className="cm-description">{book.description}</article>}
            {!node.messages.length && <p className="cm-start">{welcome}</p>}
            {node.messages.map(this.message.bind(this))}
          </div>
          <Composer ref={this.composer} {...this.props}/>
        </section>
        <aside className="cm-side">
          <div className="line"><strong>{mode}</strong><span className="spacer"/>
            <button title="关闭要点" className="bare cm-panel-toggle" onClick={this.togglePanel.bind(this)}><X/></button>
          </div>
          {this.notes()}
        </aside>
      </div>
      {this.menu()}
    </div>;
  }

  private scroll() {

    const active = document.getElementById('cm-' + this.props.anchor);

    if (active) {
      active.scrollIntoView({ block: 'center' });
    } else {
      this.toEnd();
    }
  }

  private track() {

    const feed = this.feed.current;

    if (feed) {
      this.bAtEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 30;
    }
  }

  private toEnd() {

    const feed = this.feed.current;

    if (feed) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  private togglePanel() {

    this.setState({ bOpen: !this.state.bOpen });
  }

  private hideMenu() {

    if (this.state.target) {
      this.setState({ target: '' });
    }
  }

  private select(target: string, raw: string, event: MouseEvent<HTMLElement>) {

    event.preventDefault();
    event.stopPropagation();
    let text = raw;
    const phrase = trimmedSelection(event.currentTarget);

    if (phrase) {
      if (raw.includes(phrase)) {
        text = phrase;
      }
    }

    const left = Math.max(8, Math.min(event.clientX, window.innerWidth - 188));
    this.setState({ target, text, left, top: event.clientY });
  }

  private cite(text: string) {

    if (this.composer.current) {
      if (!this.props.bReadOnly) {
        this.composer.current.append('> ' + text.replaceAll('\n', '\n> ') + '\n');
      }
    }
  }

  private quote() {

    this.cite(this.state.text);
    this.setState({ bOpen: false, target: '' });
  }

  private menu() {

    const { target, text, left, top } = this.state;
    const { node, book, open, bReadOnly } = this.props;
    const stage = node.stage === '讨论' ? '计划' : '讨论';
    let menu;

    if (target) {
      const options = { book, node, stage, target, quote: text };
      const position = { left, top: `clamp(8px, ${top}px, 100dvh - var(--host-space) - 130px)` };
      menu = <div className="cm-menu" role="menu" style={position}>
        <button disabled={bReadOnly} onClick={open.bind(null, 'session', options)}>
          <Plus/>{stage === '计划' ? '生成计划会话' : '新建讨论会话'}</button>
        <button disabled={bReadOnly} onClick={this.quote.bind(this)}><CornerUpLeft/>引用到输入区</button>
        <button onClick={this.hideMenu.bind(this)}><X/>取消</button>
      </div>;
    }

    return menu;
  }

  private message(item: Message) {

    const { host, node, book, open, anchor, bReadOnly } = this.props;
    let share;
    let title = item.author;
    const bOwn = item.author === host;

    if (item.kind !== '消息') {
      title += ' · ' + item.kind;
    }

    if (item.kind === '结论') {
      let reason = '';

      for (const ancestor of lineage(book, node.parent)) {
        if (ancestor.stage === '讨论') {
          reason = ancestor.bEnabled ? '可推送' : '上级讨论已禁用';
          break;
        }
      }

      let bDisabled = bReadOnly;

      if (reason !== '可推送') {
        bDisabled = true;
      }

      share = <button className="bare" title={reason || '没有上级讨论'} disabled={bDisabled}
        onClick={open.bind(null, 'preview', { node, book, target: item.id })}><Send/>推送到上级讨论</button>;
    }

    return <article key={item.id} className="cm-message" id={'cm-' + item.id} data-own={bOwn} data-mark={anchor === item.id}>
      <small>{title}　{dateText(item.time)}</small>
      <div className="cm-balloon" onContextMenu={this.select.bind(this, item.id, item.text)}>{item.text}</div>
      {item.source && this.source(item.source)}
      <div className="line">
        {share}
        <button title="消息操作" className="bare" onClick={this.select.bind(this, item.id, item.text)}><MoreHorizontal/></button>
      </div>
    </article>;
  }

  private source(value: string) {

    const { book, navigate } = this.props;
    const [id, message] = value.split('/');
    const entry = book.sessions.find(matchesId.bind(null, id));
    let content: ReactNode = '来源会话已移入回收站';

    if (entry) {
      if (stateOf(book, id) !== 'trash') {
        content = <button className="bare" title="查看来源" onClick={navigate.bind(null, book.id, id, message || '')}>
          <CornerUpLeft/>{entry.name}</button>;
      }
    } else if (value.startsWith('Codex · ')) {
      const [, native, line] = value.split(' · ');
      content = <span title={value}>Codex · {native.slice(0, 8)} · {line}</span>;
    }

    return <small className="cm-source-id">{content}</small>;
  }

  private notes(): ReactNode {

    const { node, book, open, bReadOnly } = this.props;
    const rows: ReactNode[] = [];

    if (node.stage === '计划') {
      rows.push(<div className="cm-plan-title" key="add">
        <small>自动维护 · 已确认 {node.confirmed.length} 版</small>
        <button disabled={bReadOnly} onClick={open.bind(null, 'task', { book, node })}><Plus/>添加任务</button>
      </div>);
      rows.push(...node.plan.tasks.map(this.task.bind(this)));

      for (const note of node.plan.conclusions) {
        rows.push(<div key={note.id} className="cm-card"><small>讨论结论 · 待确认</small>{note.text}</div>);
      }

      for (const note of node.pending) {
        const spec = { book, node, target: note.id, quote: note.text };
        rows.push(<button key={note.id} disabled={bReadOnly} onClick={open.bind(null, 'synchronize', spec)}>核对待同步结论</button>);
      }

      for (const plan of [...node.confirmed].reverse()) {
        rows.push(<details key={plan.version}>
          <summary>已确认 v{plan.version} · {dateText(plan.time)}</summary>
          {plan.tasks.map(versionTask)}
          {plan.conclusions.map(point)}
        </details>);
      }
    } else if (node.stage === '执行') {
      if (this.props.snapshot.project.bStandalone) {
        rows.push(<small key="queue">升级为目录项目后可启动任务。</small>);
      } else {
        rows.push(<QueuePanel key="queue" {...this.props}/>);
      }

      const parent = book.sessions.find(matchesId.bind(null, node.parent));

      if (parent) {
        const version = parent.confirmed[node.basis - 1];

        if (version) {
          rows.push(<b key="plan">依据已确认计划 v{version.version}</b>, ...version.tasks.map(versionTask));
          rows.push(...version.conclusions.map(point));
        }
      }
    } else {
      rows.push(...node.messages.filter(isPoint).slice(-8).map(point));

      if (!rows.length) {
        rows.push(<small key="empty">发送消息后，最近的讨论要点会显示在这里。</small>);
      }
    }

    rows.push(<div className="cm-plan-title" key="decisions">
      <strong>分支决定</strong>
      <button className="bare" title="添加决定" disabled={bReadOnly} onClick={open.bind(null, 'decision', { node, book })}>
        <Plus/></button>
    </div>);

    for (const decision of book.decisions) {
      if (decision.owner === node.id) {
        rows.push(<button key={decision.id} className="cm-item" disabled={bReadOnly}
          onClick={open.bind(null, 'decision', { book, node, decision })}>
          <span><small>{decision.state}</small>{decision.text}</span><ChevronRight/>
        </button>);
      }
    }

    return rows;
  }

  private task(item: Task) {

    const { node, book, open, bReadOnly } = this.props;
    return <div className="cm-card" key={item.code}>
      <div className="line">
        <small>{item.code} · v{item.version}</small><span className="spacer"/>
        <button className="bare" title={'编辑 ' + item.code} disabled={bReadOnly}
          onClick={open.bind(null, 'task', { book, node, task: item })}><Settings2/></button>
        <button className="bare" title={'引用 ' + item.code} onClick={this.select.bind(this, item.code, item.text)}>
          <ArrowUpRight/></button>
      </div>
      <div onContextMenu={this.select.bind(this, item.code, item.text)}>{item.text}</div>
      {item.acceptance && <small>验收　{item.acceptance}</small>}
      {item.files && <small>范围　{item.files}</small>}
      {!!item.needs.length && <small>依赖　{item.needs.join('、')}</small>}
    </div>;
  }
}

function point(item: Message) {

  return <p key={item.id} className="cm-point">{item.text}</p>;
}

function versionTask(item: Task) {

  return <p className="cm-point" key={item.code}><b>{item.code}</b>　{item.text}
    <small>{item.acceptance}　{item.files}</small></p>;
}
