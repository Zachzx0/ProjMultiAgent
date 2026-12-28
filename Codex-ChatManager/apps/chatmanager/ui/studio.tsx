import { Component, createRef, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowLeftRight, BookOpenText, ChevronRight, FileDown, FolderOpen, History, Menu, Plus,
  Search, Settings2, X,
} from 'lucide-react';
import { DESKTOP, EDITOR, errorText, type Snapshot, type View } from '../../../packages/chatmanager/protocol';
import {
  matchesId, phaseOf, stages, stateOf, type Decision, type Requirement, type Session, type Summary,
} from '../../../packages/chatmanager/records';
import { dateText, sessionClass, type Controls, type WindowSpec } from './controls';
import { Conversation } from './conversation';
import { EditWindow } from './forms';
import { LookupWindow } from './lookup';
import { Tree } from './tree';
import { Board } from './board';
import { ModelWindow } from './model-window';
import { JobWindow } from './job-window';
import { ProjectWindow } from './project-window';

interface Props {
  snapshot: Snapshot;

  host: string;

  call: (request: Record<string, unknown>) => Promise<View>;

  leave: () => void;

  upgrade: () => void;

  bOffline: boolean;
}

interface State {
  bDocked: boolean;

  bDrawer: boolean;

  bNarrow: boolean;

  bMenu: boolean;

  bSettings: boolean;

  width: number;

  anchor: string;

  tabs: string[];

  spec?: WindowSpec;

  error: string;
}

function isLookup(kind: string) {

  return ['preview', 'exportPreview', 'history', 'context', 'search'].includes(kind);
}

function readable(book: Summary, item: Session) {

  return stateOf(book, item.id) === 'live';
}

function statusText(book: Requirement) {

  return <div className="cm-meta">
    <em>{phaseOf(book)}</em>
    <small>创建时间　{dateText(book.created)}</small>
    <small>最近修改　{dateText(book.modified)}</small>
    <small>版本 {book.version}</small>
  </div>;
}

function initialTabs(snapshot: Snapshot) {

  const current = snapshot.library.focus.session;
  const ids = [];

  if (current) {
    ids.push(current);
  }

  return ids;
}

export class Studio extends Component<Props, State> {
  public override state: State = {
    bDocked: this.props.host === DESKTOP, bDrawer: false, bNarrow: window.innerWidth < 780,
    bSettings: false, bMenu: false, width: 270, tabs: initialTabs(this.props.snapshot), anchor: '', error: '',
  };

  private readonly editorFocus = this.receive.bind(this);

  private readonly conversation = createRef<Conversation>();

  private readonly visibleTab = createRef<HTMLSpanElement>();

  private readonly reveal = this.revealTab.bind(this);

  private readonly resize = this.adaptTreeToWidth.bind(this);

  private bNavigating = false;

  public override componentDidMount() {

    window.addEventListener('resize', this.resize);

    if (this.props.host === EDITOR) {
      window.addEventListener('message', this.editorFocus);
    }
  }

  public override componentWillUnmount() {

    window.removeEventListener('resize', this.resize);
    window.removeEventListener('message', this.editorFocus);
  }

  public override componentDidUpdate(previous: Props) {

    const { focus } = this.props.snapshot.library;
    const before = previous.snapshot.library.focus;

    if (focus.cursor !== before.cursor) {
      const tabs = new Set(this.state.tabs);

      if (focus.session) {
        tabs.add(focus.session);
      }

      this.setState({
        tabs: [...tabs], bSettings: false, bMenu: false, bDrawer: false, spec: undefined, error: '',
      }, this.reveal);
    }
  }

  public override render() {

    const { snapshot, call } = this.props;
    const { book } = snapshot.library;
    const { bDocked, bDrawer, spec, error, width } = this.state;
    const bTree = this.treeVisible();

    const bKeepTree = bDocked || bDrawer;

    const controls: Controls = { snapshot, call, open: this.open.bind(this), navigate: this.navigate.bind(this) };
    let body;
    let dialog;

    if (book) {
      body = this.requirement(controls, book);
    } else {
      body = this.home();
    }

    if (spec) {
      const props = { ...controls, spec, close: this.dismiss.bind(this) };

      if (isLookup(spec.kind)) {
        dialog = <LookupWindow key={spec.kind} {...props}/>;
      } else if (spec.kind === 'project') {
        dialog = <ProjectWindow {...props}/>;
      } else if (['preferences', 'profile', 'execute', 'launch'].includes(spec.kind)) {
        dialog = <ModelWindow key={spec.kind} {...props}/>;
      } else if (['review', 'revision'].includes(spec.kind)) {
        dialog = <JobWindow key={spec.kind} {...props}/>;
      } else {
        dialog = <EditWindow key={spec.kind} {...props}/>;
      }
    }

    return <div className="cm-studio" data-tree={bTree}
      style={{ gridTemplateColumns: bTree ? width + 'px 5px minmax(0,1fr)' : 'minmax(0,1fr)' }}>
      {bKeepTree && <>
        <button className="cm-shade" aria-label="关闭需求列表" onClick={this.toggleTree.bind(this)}/>
        <Tree {...controls} close={this.toggleTree.bind(this)}/>
        <div className="cm-grip" title="拖动调整列表宽度"
          onPointerDown={this.dragStart.bind(this)} onPointerMove={this.drag.bind(this)}/>
      </>}
      <div className="cm-main">
        {this.header()}
        {snapshot.agents.warning && <p className="alert" role="alert">{snapshot.agents.warning}</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        {body}
      </div>
      {dialog}
    </div>;
  }

  private receive(event: MessageEvent) {

    const { requirement, session } = event.data;

    if (typeof requirement === 'string') {
      if (typeof session === 'string') {
        this.navigate(requirement, session, '');
      }
    }
  }

  private revealTab() {

    const active = this.visibleTab.current;

    if (active) {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private dragStart(event: PointerEvent<HTMLDivElement>) {

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  private drag(event: PointerEvent<HTMLDivElement>) {

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      this.setState({ width: Math.max(220, Math.min(window.innerWidth - 415, event.clientX, 475)) }, this.reveal);
    }
  }

  private treeVisible() {

    const { bNarrow, bDrawer, bDocked } = this.state;
    return bNarrow ? bDrawer : bDocked;
  }

  private adaptTreeToWidth() {

    const bNarrow = window.innerWidth < 780;

    // 切换到内嵌卡片时不自动打开抽屉，保留宽屏列表的展开状态。
    if (bNarrow !== this.state.bNarrow) {
      this.setState({ bNarrow, bDrawer: false }, this.reveal);
    } else {
      this.revealTab();
    }
  }

  private toggleTree() {

    if (this.state.bNarrow) {
      this.setState({ bDrawer: !this.state.bDrawer }, this.reveal);
    } else {
      this.setState({ bDocked: !this.state.bDocked }, this.reveal);
    }
  }

  private toggleMenu() {

    this.setState({ bMenu: !this.state.bMenu });
  }

  private dismiss() {

    this.setState({ spec: undefined });
  }

  private async open(kind: string, spec: Partial<WindowSpec>) {

    try {
      if (this.conversation.current) {
        await this.conversation.current.flush();
      }

      this.setState({ spec: { ...spec, kind }, bMenu: false, error: '' });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private async navigate(book: string, session: string, message: string) {

    if (!this.bNavigating) {
      this.bNavigating = true;

      try {
        if (this.conversation.current) {
          await this.conversation.current.flush();
        }

        await this.props.call({ op: 'focus', requirement: book, session });
        this.setState({ anchor: message, bSettings: false, bMenu: false, error: '' });
      } catch (error) {
        this.setState({ error: errorText(error) });
      } finally {
        this.bNavigating = false;
      }
    }
  }

  private async prepareProjectAction(action: () => void) {

    try {
      if (this.conversation.current) {
        await this.conversation.current.flush();
      }

      action();
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private closeTab(book: Requirement, session: string) {

    const tabs = new Set(this.state.tabs);
    tabs.delete(session);
    this.setState({ tabs: [...tabs] });

    if (this.props.snapshot.library.focus.session === session) {
      void this.navigate(book.id, '', '');
    }
  }

  private async settings() {

    try {
      if (this.conversation.current) {
        await this.conversation.current.flush();
      }

      this.setState({ bSettings: true, bMenu: false, error: '' });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private manage() {

    const { focus } = this.props.snapshot.library;

    if (this.state.bSettings) {
      this.setState({ bSettings: false, bMenu: false }, this.reveal);
    } else if (focus.session) {
      void this.navigate(focus.requirement, '', '');
    }
  }

  private header() {

    const { snapshot, host } = this.props;
    const { project, editors, desktops, library } = snapshot;
    const { book } = library;
    let actions;

    if (host === DESKTOP) {
      actions = <>
        {project.bStandalone && <button title="独立项目" onClick={this.prepareProjectAction.bind(this, this.props.upgrade)}>
          升级为目录项目</button>}
        <button className="bare" title="切换项目" aria-label="切换项目"
          onClick={this.prepareProjectAction.bind(this, this.props.leave)}>
          <ArrowLeftRight/><span>切换项目</span></button>
      </>;
    }

    return <div className="cm-trail">
      <button className="bare" title="需求列表" onClick={this.toggleTree.bind(this)}><Menu/></button>
      <button className="bare" title={project.path} onClick={this.navigate.bind(this, '', '', '')}>
        <FolderOpen/><span>{project.name}</span></button>
      <small>#{project.id.slice(0, 8)}</small>
      {book && <><ChevronRight/><button className="bare cm-book-link" title="返回需求和任务"
        onClick={this.navigate.bind(this, book.id, '', '')}><b>{book.name}</b></button></>}
      <span className="spacer"/>
      <small title={'项目变更版本 ' + library.revision}>VS Code · {editors}　Codex · {desktops}</small>
      <button className="bare" title="工具与主题" onClick={this.open.bind(this, 'preferences', {})}><Settings2/></button>
      {actions}
    </div>;
  }

  private home() {

    const items = [];

    for (const book of this.props.snapshot.library.records) {
      if (book.state === 'live') {
        items.push(<button key={book.id} onClick={this.navigate.bind(this, book.id, '', '')}>
          <span><b>{book.name}</b><small>{phaseOf(book)} · {dateText(book.modified)}</small></span><ChevronRight/>
        </button>);
      }
    }

    return <section className="cm-home">
      <div className="cm-intro">
        <BookOpenText/>
        <h1>{items.length ? '项目需求' : '从一条需求开始'}</h1>
        <p>先记录目标，再从讨论中选取文字生成计划。每条分支独立保存。</p>
        <button className="primary" onClick={this.open.bind(this, 'new', {})}><Plus/>新建需求</button>
      </div>
      <div className="cm-results">{items}</div>
      <button className="bare" onClick={this.toggleTree.bind(this)}>{this.treeVisible() ? '收起列表' : '查看归档与回收站'}</button>
    </section>;
  }

  private requirement(controls: Controls, book: Requirement) {

    const { bSettings } = this.state;
    const { session } = controls.snapshot.library.focus;
    const node = book.sessions.find(matchesId.bind(null, session));
    let body;
    let bReadOnly = this.props.bOffline;

    if (node) {
      if (stateOf(book, node.id) !== 'live') {
        bReadOnly = true;
      }

      if (!node.bEnabled) {
        bReadOnly = true;
      }
    }

    if (bSettings) {
      body = this.archive(book);
    } else if (node) {
      body = <Conversation {...controls} ref={this.conversation} key={node.id} node={node} book={book}
        bReadOnly={bReadOnly} anchor={this.state.anchor} host={this.props.host}/>;
    } else {
      body = this.overview(book, controls);
    }

    return <>
      <div className="cm-sections">
        <button aria-pressed={!bSettings} onClick={this.manage.bind(this)}>会话管理</button>
        <button aria-pressed={bSettings} onClick={this.settings.bind(this)}>需求设置</button>
        <span className="spacer"/>
        {!controls.snapshot.project.bStandalone && <button title="引用 Codex 历史" className="bare"
          onClick={this.open.bind(this, 'history', { book })}><History/><span>引用历史</span></button>}
        <button title="搜索会话" className="bare" onClick={this.open.bind(this, 'search', { book })}><Search/></button>
      </div>
      {!bSettings && this.tabs(book)}
      {body}
    </>;
  }

  private tabs(book: Requirement) {

    const tabs = [];
    const actions = [];

    for (const key of this.state.tabs) {
      const item = book.sessions.find(matchesId.bind(null, key));

      if (item) {
        if (readable(book, item)) {
          const bCurrent = key === this.props.snapshot.library.focus.session;
          tabs.push(<span key={key} ref={bCurrent ? this.visibleTab : undefined} data-current={bCurrent}>
            <button title={item.name} onClick={this.navigate.bind(this, book.id, key, '')}>{item.name}</button>
            <button title={'关闭页签 ' + item.name} onClick={this.closeTab.bind(this, book, key)}><X/></button>
          </span>);
        }
      }
    }

    for (const stage of stages) {
      actions.push(<button key={stage} onClick={this.open.bind(this, 'session', { stage, book })}>
        <Plus/>新建{stage}会话</button>);
    }

    return <div className="cm-tabs">
      <div className="cm-scroll-tabs">{tabs}</div>
      <button aria-expanded={this.state.bMenu} title="新建会话" onClick={this.toggleMenu.bind(this)}><Plus/></button>
      {this.state.bMenu && <div className="cm-menu cm-add">{actions}</div>}
    </div>;
  }

  private overview(book: Requirement, controls: Controls) {

    const rows: ReactNode[] = [];

    for (const session of book.sessions) {
      if (readable(book, session)) {
        rows.push(<button key={session.id} className="cm-item" data-disabled={!session.bEnabled}
          onClick={this.navigate.bind(this, book.id, session.id, '')}>
          <em className={sessionClass(session.stage)}>{session.stage}</em>
          <span>{session.name}</span><small>{dateText(session.modified)}</small><ChevronRight/>
        </button>);

      }
    }

    const entries = [];

    for (const [index, event] of book.log.entries()) {
      entries.unshift(<div key={index}><small>{dateText(event.time)}</small>{event.text}</div>);
    }

    return <article className="cm-page">
      <h1>{book.name}</h1>{statusText(book)}
      <p className="cm-description">{book.description || '在需求设置中补充目标和验收条件。'}</p>
      <Board {...controls} book={book} key={book.id}/>
      <h3>会话 · {rows.length}</h3>{rows}
      <details className="cm-log"><summary>变更记录 · {entries.length}</summary>{entries}</details>
    </article>;
  }

  private archive(book: Requirement) {

    const decisions = [];

    for (const decision of book.decisions) {
      if (stateOf(book, decision.owner) !== 'trash') {
        decisions.push(this.decision(book, decision));
      }
    }

    return <article className="cm-page">
      <div className="line"><h1>{book.name}</h1><span className="spacer"/>
        <button onClick={this.open.bind(this, 'rename', { book })}><Settings2/>编辑需求</button>
        <button onClick={this.open.bind(this, 'exportPreview', { book })}><FileDown/>导出 Markdown</button>
      </div>
      {statusText(book)}
      <h3>需求说明</h3>
      <p className="cm-description">{book.description || '尚未填写'}</p>
      <div className="line"><h3>决定 · {decisions.length}</h3><span className="spacer"/>
        <button onClick={this.open.bind(this, 'decision', { book })}><Plus/>添加决定</button>
      </div>
      {decisions}
      <small>只向所有分支提供已确认的需求级决定。其余决定保留在所属分支。</small>
    </article>;
  }

  private decision(book: Requirement, decision: Decision) {

    const node = book.sessions.find(matchesId.bind(null, decision.owner));
    const text = [];
    const versions = [...decision.history, decision];

    for (const [index, edit] of versions.entries()) {
      let source = edit.source;

      if (node) {
        const original = node.messages.find(matchesId.bind(null, edit.source));

        if (original) {
          source = original.text;
        }
      }

      text.push(<p key={index}>{edit.text} · {edit.state}<small>{dateText(edit.time)}　原话或来源　{source}</small></p>);
    }

    let scope = '需求级';

    if (!decision.bPublic) {
      if (node) {
        scope = node.name;
      }
    }

    return <div key={decision.id} className="cm-card">
      <div className="line"><em>{decision.state}</em><b>{decision.text}</b><span className="spacer"/>
        <button onClick={this.open.bind(this, 'decision', { book, node, decision })}>修正</button>
      </div>
      <small>{scope}</small>
      <details><summary>查看来源与修改记录</summary>{text}</details>
    </div>;
  }
}
