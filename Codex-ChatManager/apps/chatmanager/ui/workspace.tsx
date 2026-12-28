import { Component, createRef, type ChangeEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeftRight, ArrowUp, Check, CheckCheck, ChevronDown, CircleAlert, ClipboardCheck,
  FolderClosed, FolderOpen, FolderPlus, Layers, Maximize2, MessageSquare, Minimize2, Plus, RefreshCw, Scan, X,
} from 'lucide-react';
import {
  DESKTOP, EDITOR, VERSION, errorText, type Entry, type Project, type Snapshot, type View,
} from '../../../packages/chatmanager/protocol';
import { createHost, type Host } from './host';
import { Studio } from './studio';

interface Props {
  host: Host;
}

interface ProjectField {
  name: string;

  value: string;
}

interface State {
  data?: View;

  topic: string;

  dialog: string;

  target?: Entry;

  title: string;

  path: string;

  grantProject: string;

  projectName: string;

  folderMode: string;

  folderPath: string;

  draft: string;

  error: string;

  displayTarget: string;

  displayNotice: string;

  bSwitching: boolean;

  bBusy: boolean;

  bOffline: boolean;

  bProbe: boolean;
}

function isTopic(entry: Entry) {

  return entry.kind === 'create';
}

function timeStamp(time: number) {

  return new Date(time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function topicOption(item: Entry) {

  return <option key={item.id} value={item.id}>{item.text}</option>;
}

function selectedTopic(project: Snapshot, preferred: string) {

  const topics = project.entries.filter(isTopic);
  let selected = '';

  for (const entry of topics) {
    if (entry.id === preferred) {
      selected = entry.id;
      break;
    }

    if (!selected) {
      selected = entry.id;
    }
  }

  return selected;
}

function checkName(kind: string) {

  return kind === 'scope' ? '模拟扩大文件范围' : '测试验收';
}

function decisionNote(kind: string) {

  let note = '两端将同步这次测试结果。不会运行任务、提交代码或调用模型。';

  if (kind === 'scope') {
    note = '模拟将范围从 Search.ts 扩大到 SearchView.ts。只记录决定，不读取文件或授予写入权限。';
  }

  return note;
}

function missingInput(bBlocked: boolean, value: string) {

  let bDisabled = bBlocked;

  if (!bDisabled) {
    bDisabled = !value.trim();
  }

  return bDisabled;
}

class Workspace extends Component<Props, State> {
  public override state: State = {
    topic: '', dialog: '', title: '', path: '', draft: '', error: '', bBusy: false, bOffline: false, bProbe: false,
    displayTarget: '', displayNotice: '', bSwitching: false,
    grantProject: '', projectName: '', folderMode: 'none', folderPath: '',
  };

  private readonly list = createRef<HTMLDivElement>();

  private readonly modal = createRef<HTMLDialogElement>();

  private readonly input = createRef<HTMLTextAreaElement>();

  private readonly drafts = new Map<string, string>();

  private readonly navigate = this.focusTopic.bind(this);

  private readonly exit = this.shutdown.bind(this);

  private timer = 0;

  private generation = 0;

  private bRefreshing = false;

  private bSubmitting = false;

  private bFollow = true;

  private bClosed = false;

  public override componentDidMount() {

    window.addEventListener('pagehide', this.exit);

    if (this.props.host.name === EDITOR) {
      window.addEventListener('message', this.navigate);
    }

    void this.startConnection();
  }

  public override componentDidUpdate(_previous: Props, old: State) {

    const { host } = this.props;
    const current = this.current();

    const bTopicChanged = this.state.topic !== old.topic;
    let bReportRender = bTopicChanged;

    if (!old.data) {
      bReportRender = true;
    }

    if (old.bProbe !== this.state.bProbe) {
      bReportRender = true;
    }

    if (current) {
      const { focus, revision } = current.library;
      let selected = this.state.topic;

      if (!this.state.bProbe) {
        selected = focus.session || focus.requirement;
      }

      if (old.data && old.data.current) {
        const previous = old.data.current.library;

        if (previous.focus.cursor !== focus.cursor) {
          bReportRender = true;
        } else if (previous.revision !== revision) {
          bReportRender = true;
        }
      }

      if (bReportRender) {
        if (host.rendered) {
          host.rendered(current.binding, selected);
        }
      }
    }

    const dialog = this.modal.current;

    if (dialog) {
      if (this.state.dialog && !dialog.open) {
        dialog.showModal();
      } else if (!this.state.dialog && dialog.open) {
        dialog.close();
      }
    }

    if (bTopicChanged) {
      this.bFollow = true;
    }

    const feed = this.list.current;

    if (feed) {
      if (this.bFollow) {
        feed.scrollTop = feed.scrollHeight;
      }
    }
  }

  public override componentWillUnmount() {

    this.shutdown();
  }

  public override render() {

    const { data, error, bOffline } = this.state;
    const { name } = this.props.host;
    let body = <div className="empty" role="status">正在连接本机后台…</div>;
    let detail = '';

    if (data) {
      detail = `后台 ${data.instance.slice(0, 8)} · PID ${data.pid}`;

      if (data.current) {
        if (this.state.bProbe) {
          body = this.workspace(data.current);
        } else {
          body = <Studio key={data.current.binding} snapshot={data.current} host={name} bOffline={bOffline}
            upgrade={this.prepareProject.bind(this, true)}
            call={this.studioRequest.bind(this)} leave={this.perform.bind(this, 'leave', {})}/>;
        }
      } else {
        body = this.catalog(data);
      }
    } else if (error) {
      body = <div className="empty cm-connection-error"><CircleAlert/><h2>面板未连接</h2>
        <p role="alert">{error}</p>
        {this.props.host.bCanRetry && <button className="primary" onClick={this.startConnection.bind(this)}>
          <RefreshCw/>重新连接</button>}
      </div>;
    }

    let status = '连接中';
    let bOnline = false;

    if (data) {
      status = '本机已连接';
      bOnline = true;
    }

    if (bOffline) {
      status = '连接中断';
      bOnline = false;
    }

    let alert = '';

    if (data) {
      alert = this.state.dialog ? '' : error;
    }

    const appearance = this.current();
    let theme = 'host';
    let bShowProbe = false;

    if (appearance) {
      theme = appearance.agents.theme;
      bShowProbe = !appearance.project.bStandalone;
    }

    return <main data-palette={theme}>
      <header className="brand">
        <span className="logo"><MessageSquare size={17}/></span><strong>ChatManager</strong>
        <span className="tag">{name}</span>
        <span className="spacer"/>
        {this.displayControl()}
        {bShowProbe && <button className="bare cm-probe" onClick={this.toggleProbe.bind(this)}>
          {this.state.bProbe ? '返回需求' : '双端联调'}
        </button>}
        <span className="indicator" data-online={bOnline}><i/>{status}</span>
      </header>
      {this.state.displayNotice && <div className="line cm-display-notice" role="status">
        <span>{this.state.displayNotice}</span><button className="bare" aria-label="关闭提示"
          onClick={this.dismissDisplayNotice.bind(this)}><X/></button>
      </div>}
      {alert && <div className="alert" role="alert">{alert}</div>}
      {body}
      <footer><span>本机存储 · {VERSION}</span><span data-testid="service">{detail}</span></footer>
      {this.dialog()}
    </main>;
  }

  private async startConnection() {

    this.setState({ error: '', bOffline: false });

    try {
      const data = await this.props.host.start(this.displayChanged.bind(this));
      let topic = '';
      let path = '';

      if (data.current) {
        topic = selectedTopic(data.current, data.suggested ?? '');
      } else {
        path = data.suggested ?? '';
      }

      if (!this.bClosed) {
        this.setState({ data, topic, path, bOffline: false, error: '' });
        this.timer = window.setInterval(this.refresh.bind(this), 2200);
      }
    } catch (error) {
      if (!this.bClosed) {
        this.setState({ error: errorText(error), bOffline: true });
      }
    }
  }

  private displayControl() {

    const { displayTarget, bSwitching } = this.state;
    let button;

    if (displayTarget) {
      const bInline = displayTarget === 'inline';
      const label = bInline ? '对话内显示' : '全屏显示';
      const icon = bInline ? <Minimize2/> : <Maximize2/>;
      button = <button type="button" className="bare cm-display" aria-label={label} title={label}
        disabled={bSwitching} onClick={this.switchDisplay.bind(this)}>{icon}<span>{label}</span></button>;
    }

    return button;
  }

  private displayChanged(displayTarget: string) {

    if (displayTarget !== this.state.displayTarget) {
      this.setState({ displayTarget, displayNotice: '' });
    }
  }

  private dismissDisplayNotice() {

    this.setState({ displayNotice: '' });
  }

  private async switchDisplay() {

    const { host } = this.props;

    if (host.switchDisplay) {
      this.setState({ bSwitching: true, displayNotice: '' });

      try {
        await host.switchDisplay(this.state.displayTarget);
      } catch {
        this.setState({ displayNotice: 'Codex 未切换显示方式，当前会话已保留。' });
      } finally {
        this.setState({ bSwitching: false });
      }
    }
  }

  private toggleProbe() {

    this.setState({ bProbe: !this.state.bProbe });
  }

  private async studioRequest(input: Record<string, unknown>) {

    const current = this.current();

    if (!current) {
      throw new Error('请先连接项目。');
    }

    const bQuery = ['query', 'context', 'project'].includes(String(input.op));

    if (!bQuery) {
      this.generation += 1;
    }

    const result = await this.props.host.call({ ...input, binding: current.binding });
    const active = this.current();

    if (active) {
      if (active.binding === current.binding) {
        if (result.current) {
          if (result.current.library.revision >= active.library.revision) {
            this.generation += 1;
            this.showSnapshot(result);
          }
        }
      }
    }

    return result;
  }

  private shutdown() {

    if (this.bClosed) {
      return;
    }

    window.removeEventListener('message', this.navigate);
    window.removeEventListener('pagehide', this.exit);
    window.clearInterval(this.timer);
    this.props.host.dispose();
    this.bClosed = true;
  }

  private async refresh() {

    if (!this.bRefreshing && !this.bSubmitting) {
      this.bRefreshing = true;
      const generation = this.generation;

      try {
        const current = this.current();
        let request: object = { op: 'catalog' };

        if (current) {
          request = { op: 'read', binding: current.binding };
        }

        const data = await this.props.host.call(request);

        if (generation === this.generation) {
          this.showSnapshot(data);
        }
      } catch (error) {
        if (generation === this.generation) {
          this.setState({ bOffline: true, error: errorText(error) });
        }
      } finally {
        this.bRefreshing = false;
      }
    }
  }

  private showSnapshot(data: View) {

    let topic = this.state.topic;
    let error = this.state.error;

    if (data.current) {
      topic = selectedTopic(data.current, topic);
    }

    if (this.state.bOffline) {
      error = '';
    }

    this.setState({ data, topic, error, bOffline: false });
  }

  private current() {

    const { data } = this.state;
    return data && data.current;
  }

  private async perform(op: string, extra: object = {}) {

    if (!this.bSubmitting) {
      this.bSubmitting = true;
      this.generation += 1;
      this.setState({ bBusy: true, error: '' });
      const current = this.current();
      const input: Record<string, unknown> = { op, ...extra };

      if (current) {
        input.binding = current.binding;

        if (op !== 'leave' && op !== 'upgradeProject') {
          input.id = crypto.randomUUID();

          if (op !== 'create') {
            input.topic = this.state.topic;
          }
        }
      }

      try {
        const data = await this.props.host.call(input);
        this.finishAction(op, data);
      } catch (error) {
        this.setState({ error: errorText(error), bBusy: false });
      } finally {
        this.bSubmitting = false;
      }
    }
  }

  private finishAction(op: string, data: View) {

    let topic = this.state.topic;
    let draft = this.state.draft;

    if (op === 'message') {
      draft = '';
      this.drafts.delete(topic);
    } else if (op === 'leave' || op === 'create') {
      this.drafts.set(topic, draft);
      topic = data.receipt ?? '';
      draft = '';
    }

    let { bProbe } = this.state;

    if (data.current) {
      topic = selectedTopic(data.current, topic);
      draft = this.drafts.get(topic) ?? draft;

      if (data.current.project.bStandalone) {
        bProbe = false;
      }
    }

    this.setState({
      data, topic, draft, bProbe, title: '', path: '', dialog: '', target: undefined,
      error: '', bBusy: false, bOffline: false,
    });

    if (op === 'message') {
      window.requestAnimationFrame(this.scrollToSent.bind(this));
    }
  }

  private trackScroll() {

    const feed = this.list.current;

    if (feed) {
      this.bFollow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 24;
    }
  }

  private scrollToSent() {

    if (this.list.current) {
      this.bFollow = true;
      this.list.current.scrollTop = this.list.current.scrollHeight;
    }

    if (this.input.current) {
      this.input.current.focus();
    }
  }

  private focusTopic(event: MessageEvent) {

    const current = this.current();

    if (current) {
      if (typeof event.data.focus === 'string') {
        this.changeTopic(selectedTopic(current, event.data.focus));
      } else if (this.state.bProbe) {
        const { requirement, session } = event.data;

        if (typeof requirement === 'string' && typeof session === 'string') {
          void this.openFromSidebar(requirement, session);
        }
      }
    }
  }

  private async openFromSidebar(requirement: string, session: string) {

    try {
      await this.studioRequest({ op: 'focus', requirement, session });
      this.setState({ bProbe: false, dialog: '', error: '' });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private changeTopic(topic: string) {

    if (!this.state.bBusy) {
      this.drafts.set(this.state.topic, this.state.draft);
      this.setState({ topic, draft: this.drafts.get(topic) ?? '', dialog: '', target: undefined });
    }
  }

  private selectTopic(event: ChangeEvent<HTMLSelectElement>) {

    this.changeTopic(event.target.value);
  }

  private handleChange(event: ChangeEvent<HTMLInputElement>) {

    const value = event.target.value;

    if (event.target.name === 'path') {
      this.setState({ path: value });
    } else {
      this.setState({ title: value });
    }
  }

  private typeMessage(event: ChangeEvent<HTMLTextAreaElement>) {

    const draft = event.target.value;
    this.drafts.set(this.state.topic, draft);
    this.setState({ draft });
  }

  private keyMessage(event: KeyboardEvent<HTMLTextAreaElement>) {

    if (event.key === 'Enter') {
      if (!event.nativeEvent.isComposing) {
        if (!event.shiftKey) {
          event.preventDefault();
          this.send();
        }
      }
    }
  }

  private send() {

    const text = this.state.draft.trim();

    if (!missingInput(this.state.bOffline, text)) {
      void this.perform('message', { text });
    }
  }

  private choose(project: Project, event: MouseEvent<HTMLButtonElement>) {

    if (event.isTrusted) {
      if (project.bApproved) {
        void this.perform('choose', { project: project.id });
      } else {
        this.setState({ path: project.path, grantProject: project.id, dialog: 'grant', error: '' });
      }
    }
  }

  private openDialog(dialog: string, target?: Entry) {

    this.setState({ dialog, target, grantProject: '', error: '' });
  }

  private dismiss() {

    if (!this.state.bBusy) {
      this.setState({ dialog: '', target: undefined, error: '' });
    }
  }

  private confirm(event: MouseEvent<HTMLButtonElement>) {

    if (event.isTrusted) {
      const { dialog, title, path, target } = this.state;

      if (dialog === 'decide' && target) {
        void this.perform('decide', { target: target.id, result: event.currentTarget.value });
      } else if (dialog === 'grant') {
        const project = this.state.grantProject || undefined;
        void this.perform('grant', { path: path.trim(), project });
      } else if (dialog === 'createProject' || dialog === 'upgradeProject') {
        this.submitProject();
      } else if (dialog === 'create') {
        void this.perform('create', { text: title.trim() });
      } else if (dialog === 'scope' || dialog === 'review') {
        void this.perform(dialog);
      }
    }
  }

  private prepareProject(bUpgrade: boolean) {

    const current = this.current();
    const dialog = bUpgrade ? 'upgradeProject' : 'createProject';
    const folderMode = bUpgrade ? 'existing' : 'none';
    const projectName = current ? current.project.name : '';

    this.setState({ dialog, folderMode, projectName, folderPath: '', error: '' });
  }

  private updateProject(event: ChangeEvent<ProjectField>) {

    const { name, value } = event.target;

    if (name === 'projectName') {
      this.setState({ projectName: value, error: '' });
    } else if (name === 'folderMode') {
      this.setState({ folderMode: value, error: '' });
    } else {
      this.setState({ folderPath: value, error: '' });
    }
  }

  private submitProject() {

    const { dialog, folderMode, folderPath, projectName } = this.state;
    const bNewFolder = folderMode === 'new';
    let path = '';

    if (folderMode !== 'none') {
      path = folderPath.trim();
    }

    if (dialog === 'upgradeProject') {
      void this.perform(dialog, { path, bNewFolder });
    } else {
      void this.perform(dialog, { name: projectName.trim(), path, bNewFolder });
    }
  }

  private projectFields(bUpgrade: boolean) {

    const { bBusy, projectName, folderMode, folderPath } = this.state;
    const change = this.updateProject.bind(this);
    const bNewFolder = folderMode === 'new';
    const pathLabel = bNewFolder ? '新文件夹的完整绝对路径' : '已有文件夹的绝对路径';

    return <div className="cm-form">
      {bUpgrade && <p>「{projectName}」将保留全部需求、会话和任务。升级后不能恢复为独立项目。</p>}
      {!bUpgrade && <label>项目名称<input name="projectName" maxLength={120} disabled={bBusy} autoComplete="off"
        value={projectName} onChange={change}/></label>}
      <label>项目目录<select name="folderMode" value={folderMode} disabled={bBusy} onChange={change}>
        {!bUpgrade && <option value="none">独立项目 · 暂不关联目录</option>}
        <option value="existing">关联已有文件夹</option>
        <option value="new">新建文件夹</option>
      </select></label>
      {folderMode === 'none' && <small>可管理需求、会话和计划任务。需要访问代码或执行任务时，可升级为目录项目。</small>}
      {folderMode !== 'none' && <>
        <label>{pathLabel}<input name="folderPath" placeholder="例如 D:\Projects\Demo" value={folderPath}
          disabled={bBusy} maxLength={4096} autoComplete="off" onChange={change}/></label>
        <small>授权后，模型可按需查询此目录的代码和 Git 状态。共用目录的项目会看到相同的文件变更。</small>
      </>}
    </div>;
  }

  private projectRow(project: Project) {

    const label = project.bApproved ? '连接' : '核对目录';
    const location = project.bStandalone ? '独立项目' : project.path;

    return <button key={project.id} className="project" onClick={this.choose.bind(this, project)}
      disabled={this.state.bBusy}>
      <FolderClosed/><span><b>{project.name}</b><small>{location} · #{project.id.slice(0, 8)}</small>
        <small>待处理 {project.pendingCount ?? 0}</small></span><em>{label}</em>
    </button>;
  }

  private catalog(data: View) {

    const { bBusy, path } = this.state;
    return <section className="chooser">
      <div className="sheet">
        <div className="line">
          <h1>连接本机项目</h1><span className="spacer"/>
          <button className="primary" disabled={bBusy} onClick={this.prepareProject.bind(this, false)}>
            <Plus/>新建项目</button>
        </div>
        <p>选择已有项目，或只填名称创建独立项目。多个项目可以共用一个目录，各自保存需求和会话。</p>
        <div className="projects">{data.projects.map(this.projectRow.bind(this))}</div>
        <label htmlFor="path">按路径连接本机文件夹</label>
        <div className="line">
          <input id="path" name="path" placeholder="例如 D:\Projects\Demo" autoComplete="off" value={path}
            onChange={this.handleChange.bind(this)} disabled={bBusy}/>
          <button onClick={this.openDialog.bind(this, 'grant', undefined)}
            disabled={missingInput(bBusy, path)}><FolderPlus/>连接项目</button>
        </div>
        <small>空文件夹也能使用。需求和会话只保存在本机数据目录。</small>
      </div>
    </section>;
  }

  private workspace(current: Snapshot) {

    const { bBusy, topic } = this.state;
    const { project, entries, desktops, editors } = current;
    const topics = entries.filter(isTopic);
    const bDesktop = this.props.host.name === DESKTOP;
    let content;

    if (topic) {
      content = this.chat(current);
    } else {
      content = this.emptyProject();
    }

    return <section className="workspace">
      <div className="projectBar">
        <div className="line" title={project.path}>
          <FolderOpen/><h1>{project.name}</h1><small>#{project.id.slice(0, 8)}</small>
          {bDesktop && <button className="bare" disabled={bBusy} onClick={this.perform.bind(this, 'leave', {})}>
            <ArrowLeftRight/>切换项目</button>}
        </div>
        <div className="peers" data-testid="peers">
          <span data-active={editors > 0}>VS Code · {editors}</span>
          <span data-active={desktops > 0}>Codex · {desktops}</span>
          <span>版本 {current.revision}</span>
        </div>
      </div>
      <div className="toolbar">
        {topic && <label className="topic">
          <Layers/>
          <select aria-label="切换需求" value={topic} onChange={this.selectTopic.bind(this)} disabled={bBusy}>
            {topics.map(topicOption)}
          </select>
          <ChevronDown/>
        </label>}
        <button className="new" disabled={bBusy} onClick={this.openDialog.bind(this, 'create', undefined)}>
          <Plus/>新建需求</button>
      </div>
      {current.lastChange && <div className="status" data-testid="departure">{current.lastChange}</div>}
      {content}
    </section>;
  }

  private emptyProject() {

    return <div className="empty"><MessageSquare/><h2>还没有联调会话</h2>
      <p>新建一条测试需求，然后在另一端连接同一目录。</p></div>;
  }

  private chat(current: Snapshot) {

    const { topic, draft, bBusy, bOffline } = this.state;
    const replies = new Map<string, Entry>();
    const rows = [];

    for (const entry of current.entries) {
      if (entry.kind === 'decide') {
        replies.set(entry.target, entry);
      }
    }

    for (const entry of current.entries) {
      if (entry.topic === topic) {
        if (entry.kind === 'message') {
          rows.push(this.message(entry));
        } else if (entry.kind === 'review' || entry.kind === 'scope') {
          rows.push(this.confirmation(entry, replies.get(entry.id)));
        }
      }
    }

    let bBlocked = bBusy;

    if (bOffline) {
      bBlocked = true;
    }

    return <div className="chat">
      <div className="feed" ref={this.list} onScroll={this.trackScroll.bind(this)} role="log" aria-label="会话消息">
        <div className="start"><span>联调会话</span><small>#{topic.slice(0, 8)}</small></div>
        {rows.length === 0 && <div className="hint">发送一条测试消息，两个面板都会收到。</div>}
        {rows}
      </div>
      <div className="compose">
        <textarea aria-label="测试消息" placeholder="输入测试消息，Shift + Enter 换行" rows={2} ref={this.input}
          value={draft} disabled={bBusy} maxLength={2000} onChange={this.typeMessage.bind(this)}
          onKeyDown={this.keyMessage.bind(this)}/>
        <div className="actions">
          <button disabled={bBlocked} onClick={this.openDialog.bind(this, 'review', undefined)}>
            <ClipboardCheck/>发起验收</button>
          <button disabled={bBlocked} onClick={this.openDialog.bind(this, 'scope', undefined)}>
            <Scan/>范围确认</button>
          <span className="spacer"/>
          <button className="primary send" onClick={this.send.bind(this)} disabled={missingInput(bBlocked, draft)}>
            发送<ArrowUp/></button>
        </div>
      </div>
    </div>;
  }

  private message(entry: Entry) {

    const bOwn = entry.author === this.props.host.name;
    return <article key={entry.id} className="bubble" data-own={bOwn}>
      <small>{entry.author} · {timeStamp(entry.time)}</small>
      <div>{entry.text}</div>
    </article>;
  }

  private confirmation(entry: Entry, reply?: Entry) {

    let body = <button onClick={this.openDialog.bind(this, 'decide', entry)} disabled={this.state.bBusy}>查看请求</button>;

    if (reply) {
      const result = reply.result === 'confirm' ? '已确认' : '已取消';
      body = <span className="result" data-result={reply.result}>
        <CheckCheck/>{result} · {reply.author} · 回执 {reply.id.slice(0, 8)}
      </span>;
    }

    return <article key={entry.id} className="check">
      <div><strong>{checkName(entry.kind)}</strong>
        <small>{entry.author} 发起 · {timeStamp(entry.time)}</small></div>
      {body}
    </article>;
  }

  private dialog() {

    const { dialog, bBusy, target, title, path, error } = this.state;
    let heading = '';
    let description = '';
    let button = '确认';
    let bDisabled = bBusy;
    let fields;
    let cancel = <button disabled={bBusy} onClick={this.dismiss.bind(this)}>取消</button>;

    if (dialog === 'create') {
      heading = '新建测试需求';
      button = '创建并打开';
      bDisabled = missingInput(bBusy, title);
    } else if (dialog === 'createProject' || dialog === 'upgradeProject') {
      const bUpgrade = dialog === 'upgradeProject';
      const { projectName, folderMode, folderPath } = this.state;
      heading = bUpgrade ? '升级为目录项目' : '新建项目';
      button = bUpgrade ? '确认授权并升级' : '创建并打开';
      fields = this.projectFields(bUpgrade);
      bDisabled = missingInput(bBusy, projectName);

      if (folderMode !== 'none') {
        bDisabled = missingInput(bDisabled, folderPath);

        if (!bUpgrade) {
          button = '授权并创建';
        }
      }
    } else if (dialog === 'grant') {
      heading = '授权并连接此项目';
      description = `允许此面板访问以下项目的需求、会话、源码和 Git 状态？\n${path}\n模型可按需获取项目片段。写入文件、运行项目命令、提交和推送仍需分别确认。`;
      button = '授权并连接';
    } else if (dialog === 'decide' && target) {
      heading = checkName(target.kind);
      description = decisionNote(target.kind);
      cancel = <button value="cancel" disabled={bBusy} onClick={this.confirm.bind(this)}>取消请求</button>;
    } else if (dialog) {
      heading = checkName(dialog);
      description = decisionNote(dialog);
      button = '发起请求';
    }

    return <dialog className="cm-dialog" ref={this.modal} aria-labelledby="heading" onCancel={this.dismiss.bind(this)}>
      <div className="line"><h2 id="heading">{heading}</h2><span className="spacer"/>
        <button className="bare" aria-label="关闭对话框" disabled={bBusy} onClick={this.dismiss.bind(this)}><X/></button>
      </div>
      {dialog === 'create' && <input name="title" aria-label="需求名称" value={title} placeholder="例如 背包搜索"
        maxLength={70} disabled={bBusy} onChange={this.handleChange.bind(this)}/>}
      {description && <p>{description}</p>}
      {fields}
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="buttons">
        {cancel}
        <button className="primary" disabled={bDisabled} value="confirm" onClick={this.confirm.bind(this)}>
          <Check/>{button}</button>
      </div>
    </dialog>;
  }
}

const mount = document.getElementById('app');

if (mount) {
  createRoot(mount).render(<Workspace host={createHost()}/>);
}
