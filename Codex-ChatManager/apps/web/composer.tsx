import { Component, createRef, type FormEvent, type ClipboardEvent, type DragEvent } from 'react';
import { EditorView, keymap, placeholder, type KeyBinding } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, insertNewline } from '@codemirror/commands';
import { ArrowUp, Copy, LockKeyhole, Terminal, Square, Unplug } from 'lucide-react';
import type { Detail, Summary } from '../../packages/protocol/types';
import type { Owned } from './manager';

import { type Attachment, type Capability, type Live, initialLive } from '../../packages/protocol/live';
import { ContextBar } from './context';
import { LiveView, type Outgoing } from './live';
import { Editors } from './editors';

interface ComposerProps extends Owned {
  detail: Detail;
}

function retainShortcut(binding: KeyBinding) {

  return binding.key !== 'Enter';
}

export class CreateSession extends Component<Owned> {
  public override state = { bBusy: false };

  public override render() {

    const { host } = this.props;
    const { catalog, detail, target } = host.state;
    const directories = [];

    for (const path of catalog.facets.cwd ?? []) {
      directories.push(<option key={path} value={path}/>);
    }

    const base = target ?? (detail ? detail.session : undefined);
    return <form onSubmit={this.create.bind(this)}>
      <div className="dialog-body">
        <p className="help">{catalog.bDemo ? '创建一条本地示例，不会调用模型。'
          : '通过本机 Codex 创建空白会话。默认只读，发送首条消息后才开始执行。'}</p>
        {target && <p>从“{target.title}”创建独立分支。原会话和审批仍在原窗口。</p>}
        <label className="field">工作目录
          <input required name="cwd" list="paths" defaultValue={base ? base.cwd : ''} placeholder="输入现有目录的绝对路径"/>
          <datalist id="paths">{directories}</datalist>
        </label>
        <label className="field">会话名称<input required name="title" maxLength={110}
          defaultValue={target ? target.title.slice(0, 100) + ' · 分支' : ''} placeholder="这次要完成什么？"/></label>
      </div>
      <footer>
        <button type="button" onClick={host.dismiss.bind(host)}>取消</button>
        <button className="primary" disabled={this.state.bBusy}>创建会话</button>
      </footer>
    </form>;
  }

  private async create(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();
    const { host } = this.props;
    const form = new FormData(event.currentTarget);
    const { target } = host.state;
    this.setState({ bBusy: true });

    try {
      const item = await host.api.call<Summary>('local_new', {
        cwd: form.get('cwd'), title: form.get('title'), requestId: crypto.randomUUID(), fork: target ? target.id : undefined,
      });
      host.dismiss();
      await host.select(item);
      await host.refresh();
    } catch (error) {
      host.warn(error);
      this.setState({ bBusy: false });
    }
  }
}

interface ComposeState {
  outgoing?: Outgoing;

  live: Live;

  caps: Capability;

  attachments: Attachment[];

  skills: string[];

  bReading: boolean;

  bDirty: boolean;

  permission: string;

  bPlan: boolean;

  bBusy: boolean;

  model: string;

  effort: string;
}

export class Composer extends Component<ComposerProps, ComposeState> {
  public override state: ComposeState = {
    live: initialLive(), caps: { active: '', models: [], tools: [], skills: [], bPlan: false },
    bReading: false, bDirty: false, bBusy: false, permission: 'read', bPlan: false, model: '', effort: '', attachments: [], skills: [],
  };

  private readonly container = createRef<HTMLDivElement>();

  private readonly contextBar = createRef<ContextBar>();

  private readonly editors = createRef<Editors>();

  private readonly receive = this.updateLive.bind(this);

  private readonly connected = this.status.bind(this);

  private readonly saveBeforeHide = this.flushDraft.bind(this);

  private editor?: EditorView;

  private draft = this.props.detail.draft;

  private timer?: number;

  private poll?: number;

  private bChecking = false;

  private bPendingUpdate = false;

  private revision = 0;

  private bActive = false;

  private bLoadingCaps = false;

  private bCapsReady = false;

  public override componentDidMount() {

    const { host } = this.props;
    this.bActive = true;
    document.addEventListener('visibilitychange', this.saveBeforeHide);
    window.addEventListener('pagehide', this.saveBeforeHide);

    if (this.container.current) {
      this.editor = new EditorView({
        doc: this.draft, parent: this.container.current,
        extensions: [
          history(), keymap.of([...defaultKeymap.filter(retainShortcut), ...historyKeymap]), EditorView.lineWrapping,
          placeholder('写下消息或草稿…'),
          EditorView.contentAttributes.of({ 'aria-label': '会话草稿' }),
          EditorView.domEventHandlers({ keydown: this.key.bind(this) }),
          EditorView.updateListener.of(this.changed.bind(this)),
        ],
      });
    }

    host.api.addEventListener('live', this.receive);
    host.api.addEventListener('online', this.connected);
    void this.status();
  }

  public override componentWillUnmount() {

    this.bActive = false;
    const { host } = this.props;
    host.api.removeEventListener('live', this.receive);
    host.api.removeEventListener('online', this.connected);
    document.removeEventListener('visibilitychange', this.saveBeforeHide);
    window.removeEventListener('pagehide', this.saveBeforeHide);
    window.clearTimeout(this.poll);
    this.flushDraft();

    if (this.editor) {
      this.editor.destroy();
    }
  }

  public override render() {

    const { host, detail } = this.props;
    const { live, caps, attachments, skills, model, effort, permission, bPlan, bDirty } = this.state;

    const bInteractive = live.bOwned || live.bRecoverable;

    const bAttach = bInteractive || Boolean(live.blocked);

    return <div className="compose-wrap" onPasteCapture={this.paste.bind(this)}
      onDragOver={this.dragOver.bind(this)} onDropCapture={this.drop.bind(this)}>
      <LiveView host={host} id={detail.session.id} live={live} messages={detail.messages} outgoing={this.state.outgoing}/>
      <div className="compose">
        <Editors ref={this.editors} host={host} bOwned={bInteractive}/>
        {bAttach && <ContextBar ref={this.contextBar} host={host} caps={caps} attachments={attachments} skills={skills}
          model={model} effort={effort} permission={permission} bPlan={bPlan}
          chooseModel={this.model.bind(this)} chooseEffort={this.effort.bind(this)} choosePlan={this.plan.bind(this)}
          choosePermission={this.setPermission.bind(this)} changeFiles={this.files.bind(this)} changeSkills={this.skills.bind(this)}
          bBusy={this.state.bBusy} readFiles={this.readFiles.bind(this)} insert={this.insert.bind(this)}/>}
        <div ref={this.container}/>
        {bInteractive ? this.controls() : <div className="composer-line">
          <LockKeyhole size={13}/><span>{bDirty ? '正在保存草稿…' : live.blocked || '会话只读 · 草稿保存在本机'}</span>
          <span className="grow"/>
          <button className="bare" onClick={this.copy.bind(this)} aria-label="复制草稿" title="复制草稿"><Copy size={15}/></button>
          <button className="resume" onClick={this.resume.bind(this)}><Terminal size={15}/>复制恢复命令</button>
        </div>}
      </div>
    </div>;
  }

  private controls() {

    const { live, bDirty, bBusy, bReading } = this.state;

    const bRunning = ['running', 'approval', 'input'].includes(live.runtime);

    const bOccupied = bBusy || bReading;

    const bDisabled = bOccupied ? true : this.props.host.state.bOffline;
    const usage = live.context ? Math.round((live.used / live.context) * 100) + '% 上下文' : '上下文未知';
    const label = bBusy ? '发送中…' : '发送';
    let actions = <button className="primary" disabled={bDisabled} title="发送到当前会话 · Enter 发送，Shift+Enter 换行"
      onClick={this.send.bind(this, 'start')}>{label}<ArrowUp size={15}/></button>;

    if (bRunning) {
      actions = <>
        <button onClick={this.stop.bind(this)} disabled={!live.turnId}><Square size={12}/>停止</button>
        <button onClick={this.send.bind(this, 'steer')} disabled={bDisabled}>追加</button>
        <button className="primary" onClick={this.send.bind(this, 'queue')} disabled={bDisabled}>排队</button>
      </>;
    } else if (!live.bOwned) {
      actions = <>
        <button className="bare" disabled={bDisabled} title="连接原会话以选择模型和技能，不发送消息"
          onClick={this.recover.bind(this)}>连接原会话</button>
        {actions}
      </>;
    } else if (live.runtime === 'unknown') {
      actions = <span>等待任务确认</span>;
    } else {
      actions = <>
        <button className="bare" aria-label="断开会话" title="断开后可从其他窗口接续，保留会话记录"
          disabled={bDisabled} onClick={this.disconnect.bind(this)}><Unplug size={15}/></button>
        {actions}
      </>;
    }

    let hint = live.bOwned ? usage : '发送时续接原会话';

    if (bReading) {
      hint = '正在读取附件…';
    } else if (bDirty) {
      hint = '正在保存…';
    }

    return <div className="composer-line">
      <span title={live.used + ' / ' + live.context}>{hint}</span>
      <span className="grow"/>{actions}
    </div>;
  }

  private updateLive(event: Event) {

    if ((event as CustomEvent).detail === this.props.detail.session.id) {
      if (this.bChecking) {
        this.bPendingUpdate = true;
      } else if (!this.poll) {
        this.poll = window.setTimeout(this.status.bind(this), 45);
      }
    }
  }

  private async status() {

    window.clearTimeout(this.poll);
    this.poll = undefined;
    this.bChecking = true;
    this.bPendingUpdate = false;
    const { host, detail } = this.props;
    const id = detail.session.id;

    this.revision += 1;
    const revision = this.revision;

    try {
      const live = await host.api.call<Live>('local_state', { id });

      if (this.bActive) {
        if (revision === this.revision) {
          const previous = this.state.live.runtime;

          this.setState({ live });

          if (host.api.bEmbedded) {
            if (live.bOwned) {
              if (previous !== live.runtime) {
                host.refreshRuntime(id, live.runtime);
              }
            }
          }

          if (live.bOwned) {
            await this.loadCapabilities(id);
          } else if (this.bCapsReady) {
            this.resetCapabilities();
          }
        }
      }
    } catch (error) {
      this.bLoadingCaps = false;

      if (this.bActive) {
        host.warn(error);
      }
    } finally {
      if (this.bActive) {
        if (revision === this.revision) {
          this.bChecking = false;
          this.schedulePoll();
        }
      }
    }
  }

  private schedulePoll() {

    const { live, bBusy } = this.state;

    if (this.bPendingUpdate) {
      this.poll = window.setTimeout(this.status.bind(this), 45);
    } else if (this.props.host.api.bEmbedded) {
      const bRunning = ['running', 'approval', 'input'].includes(live.runtime);
      let delay = 4500;

      if (bRunning || bBusy) {
        delay = 300;
      }

      this.poll = window.setTimeout(this.status.bind(this), delay);
    } else if (live.blocked) {
      this.poll = window.setTimeout(this.status.bind(this), 3500);
    }
  }

  private async loadCapabilities(id: string) {

    if (this.bCapsReady) {
      return;
    }

    if (!this.bLoadingCaps) {
      this.bLoadingCaps = true;
      const caps = await this.props.host.api.call<Capability>('local_caps', { id });
      this.setState({ caps });
      this.bCapsReady = true;
      this.bLoadingCaps = false;
    }
  }

  private key(event: KeyboardEvent) {

    let bComposing = event.isComposing || event.keyCode === 229;

    if (!bComposing) {
      if (this.editor) {
        bComposing = this.editor.composing;
      }
    }

    let bHandled = false;

    if (!bComposing) {
      bHandled = this.shortcut(event);
    }

    return bHandled;
  }

  private shortcut(event: KeyboardEvent) {

    const { live } = this.state;
    let bHandled = false;

    if (event.key === 'Enter') {
      const bInteractive = live.bOwned || live.bRecoverable;

      const bNewLine = event.shiftKey ? true : !bInteractive;

      if (bNewLine) {
        if (this.editor) {
          bHandled = insertNewline(this.editor);
        }
      } else {
        bHandled = true;
        const mode = live.turnId ? 'queue' : 'start';
        void this.send(mode);
      }
    } else if (this.contextBar.current) {
      if (event.key === '@') {
        if (!this.draft || /\s$/.test(this.draft)) {
          this.contextBar.current.pick();
          bHandled = true;
        }
      } else if (event.key === '/') {
        if (!this.draft) {
          this.contextBar.current.expand();
          bHandled = true;
        }
      }
    }

    return bHandled;
  }

  private changed() {

    if (this.editor) {
      const value = this.editor.state.doc.toString();

      if (this.draft !== value) {
        this.draft = value;
        this.setState({ bDirty: true });
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(this.save.bind(this), 300);
      }
    }
  }

  private flushDraft() {

    window.clearTimeout(this.timer);

    if (this.state.bDirty) {
      void this.save();
    }
  }

  private async save() {

    const { host, detail } = this.props;
    const value = this.draft;

    try {
      await host.api.call('hub_draft', { id: detail.session.id, text: value });

      if (value === this.draft) {
        this.setState({ bDirty: false });
      }
    } catch (error) {
      host.warn(error);
    }
  }

  private async send(mode: string) {

    if (this.state.bReading) {
      this.props.host.notify('图片读取完成后再发送');
    } else if (!this.state.bBusy) {
      if (!this.props.host.state.bOffline) {
        await this.submitDraft(mode);
      }
    }
  }

  private async submitDraft(mode: string) {

    const { skills } = this.state;
    const references = this.editors.current ? this.editors.current.attachments() : [];
    const attachments = [...this.state.attachments, ...references];
    const message = this.draft;

    if (message.trim().length + attachments.length + skills.length === 0) {
      this.props.host.notify('请先输入消息或添加附件');
    } else {
      await this.submit(mode, message, attachments, skills);
    }
  }

  private async submit(mode: string, message: string, attachments: Attachment[], skills: string[]) {

    const { host, detail } = this.props;
    const { live, model, effort, permission, bPlan } = this.state;
    const parts = [message.trim(), ...skills];

    for (const attachment of attachments) {
      parts.push('📎 ' + attachment.name);
    }

    const outgoing = { text: parts.filter(Boolean).join('\n'), since: Date.now(), bAccepted: false };
    const previous = this.state.outgoing;
    this.setState({ bBusy: true, outgoing });

    try {
      await host.api.call('local_send', {
        id: detail.session.id, requestId: crypto.randomUUID(), message, mode, model, effort, permission, bPlan,
        expectedTurnId: live.turnId, bResume: !live.bOwned, attachments, skills,
      });

      if (this.bActive) {
        if (message === this.draft) {
          this.replace('');
        }

        const accepted = mode === 'queue' ? previous : { ...outgoing, bAccepted: true };
        this.setState({ attachments: [], skills: [], outgoing: accepted });

        if (this.editors.current) {
          this.editors.current.clear();
        }

        if (mode === 'start') {
          void host.showLatest(detail.session.id);
        }

        await this.status();
      }
    } catch (error) {
      host.warn(error);

      if (this.bActive) {
        this.setState({ outgoing: previous });
        await this.status();
      }
    } finally {
      this.setState({ bBusy: false });
    }
  }

  private async stop() {

    const { host, detail } = this.props;

    try {
      await host.api.call('local_stop', { id: detail.session.id, expectedTurnId: this.state.live.turnId });
      await this.status();
    } catch (error) {
      host.warn(error);
    }
  }

  private resetCapabilities() {

    this.bCapsReady = false;
    this.setState({
      caps: { active: '', models: [], tools: [], skills: [], bPlan: false },
      skills: [], model: '', effort: '', bPlan: false, permission: 'read',
    });
  }

  private async disconnect() {

    const { host, detail } = this.props;
    this.setState({ bBusy: true });

    try {
      await host.api.call('local_release', { id: detail.session.id });
      await this.status();
      host.notify('已断开，可以在其他窗口继续');
    } catch (error) {
      host.warn(error);
    } finally {
      this.setState({ bBusy: false });
    }
  }

  private async recover() {

    const { host, detail } = this.props;
    this.setState({ bBusy: true });

    try {
      await host.api.call('local_resume', { id: detail.session.id, requestId: crypto.randomUUID() });
      await this.status();
    } catch (error) {
      host.warn(error);
    } finally {
      this.setState({ bBusy: false });
    }
  }

  private replace(value: string) {

    if (this.editor) {
      this.editor.dispatch({ changes: { from: 0, to: this.editor.state.doc.length, insert: value } });
    }
  }

  private paste(event: ClipboardEvent) {

    if (event.clipboardData.files.length) {
      if (this.contextBar.current) {
        event.preventDefault();
        event.stopPropagation();
        void this.contextBar.current.add(event.clipboardData.files);
      }
    }
  }

  private dragOver(event: DragEvent) {

    event.preventDefault();
  }

  private drop(event: DragEvent) {

    if (event.dataTransfer.files.length) {
      event.preventDefault();
      event.stopPropagation();

      if (this.contextBar.current) {
        void this.contextBar.current.add(event.dataTransfer.files);
      }
    }
  }

  private model(model: string) {

    this.setState({ model, effort: '' });
  }

  private effort(effort: string) {

    this.setState({ effort });
  }

  private plan(bPlan: boolean) {

    this.setState({ bPlan });
  }

  private setPermission(permission: string) {

    this.setState({ permission });
  }

  private readFiles(bReading: boolean) {

    this.setState({ bReading });
  }

  private files(attachments: Attachment[]) {

    this.setState({ attachments });
  }

  private skills(skills: string[]) {

    this.setState({ skills });
  }

  private insert(text: string) {

    this.replace(this.draft + text);
  }

  private copy() {

    if (this.draft) {
      void this.props.host.copy(this.draft, '已复制草稿');
    } else {
      this.props.host.notify('草稿为空');
    }
  }

  private resume() {

    void this.props.host.copy('codex resume ' + this.props.detail.session.id, '已复制恢复命令，请在对应工程目录运行');
  }
}
