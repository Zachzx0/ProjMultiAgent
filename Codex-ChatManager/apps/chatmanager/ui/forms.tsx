import { Component, createRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Archive, Check, X } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import {
  matchesId, outcomes, stages, stateOf, subtree, type Decision, type Summary, type Task, type Requirement,
} from '../../../packages/chatmanager/records';
import { dateText, type Controls, type WindowSpec } from './controls';

export interface ModalProps extends Controls {
  spec: WindowSpec;

  close: () => void;
}

interface FrameProps {
  title: string;

  children: ReactNode;

  close: () => void;
}

export function linkedDecisions(book: Requirement, task: Task) {

  const rows = [];

  for (const id of task.decisions) {
    const decision = book.decisions.find(matchesId.bind(null, id));

    if (decision) {
      rows.push(<small key={id}>关联决定 · {decision.state}　{decision.text}</small>);
    } else {
      rows.push(<small key={id}>关联决定已不可用，请先修正任务。</small>);
    }
  }

  return rows;
}

export class Frame extends Component<FrameProps> {
  private readonly modal = createRef<HTMLDialogElement>();

  public override componentDidMount() {

    const dialog = this.modal.current;

    if (dialog) {
      dialog.showModal();
    }
  }

  public override render() {

    const { title, close, children } = this.props;
    return <dialog className="cm-dialog" ref={this.modal} aria-label={title} onCancel={close}>
      <div className="line">
        <h2>{title}</h2><span className="spacer"/>
        <button className="bare" aria-label="关闭对话框" onClick={close}><X/></button>
      </div>
      {children}
    </dialog>;
  }
}

const titles = new Map([
  ['new', '新建需求'], ['session', '新建会话'], ['rename', '编辑资料'], ['trash', '移入回收站'],
  ['restore', '恢复记录'], ['archive', '归档'], ['enable', '启用会话'], ['disable', '禁用会话'],
  ['decision', '维护决定'], ['task', '编辑计划任务'], ['confirm', '确认计划'], ['synchronize', '同步待处理结论'],
]);

const labels = new Map([
  ['new', '创建需求'], ['session', '创建会话'], ['rename', '保存修改'], ['trash', '确认移入'],
  ['restore', '确认恢复'], ['archive', '确认归档'], ['disable', '确认禁用'], ['enable', '确认启用'],
  ['task', '保存任务'], ['decision', '保存决定'], ['confirm', '确认并创建执行会话'], ['synchronize', '更新草稿'],
]);

function option(text: string) {

  return <option key={text} value={text}>{text}</option>;
}

function field(form: FormData, key: string) {

  return String(form.get(key) ?? '').trim();
}

function taskData(form: FormData, spec: WindowSpec) {

  const { task } = spec;
  const code = task ? task.code : '';
  const needs = field(form, 'needs').toUpperCase().split(/[、,，\s]+/).filter(Boolean);
  const decisions = form.getAll('decision').map(String);
  return { code, needs, decisions, text: field(form, 'text'), files: field(form, 'files'), acceptance: field(form, 'acceptance') };
}

function values(form: FormData, spec: WindowSpec) {

  const { kind, node, stage, target, quote, decision } = spec;
  const params: Record<string, unknown> = { session: node ? node.id : '' };

  if (kind === 'new' || kind === 'rename') {
    params.name = field(form, 'name');

    if (form.has('description')) {
      params.description = field(form, 'description');
    }
  } else if (kind === 'session') {
    params.name = field(form, 'name');
    params.stage = stage ?? field(form, 'stage');

    if (quote) {
      params.target = target;
      params.quote = quote;
    }
  } else if (kind === 'task') {
    params.task = taskData(form, spec);
  } else if (kind === 'decision') {
    params.text = field(form, 'text');
    params.state = field(form, 'state');
    params.bPublic = form.has('public');

    if (decision) {
      params.target = decision.id;
      params.session = decision.owner;
    }
  } else if (kind === 'synchronize') {
    params.target = target;
  }

  return params;
}

interface EditState {
  bSaving: boolean;

  error: string;

  version: number;
}

function titleFor(spec: WindowSpec) {

  let name = '';

  if (spec.book) {
    name = spec.book.name;
  }

  if (spec.node) {
    name = spec.node.name;
  }

  return name;
}

export class EditWindow extends Component<ModalProps, EditState> {
  public override state: EditState = { bSaving: false, error: '', version: this.initialVersion() };

  private readonly form = createRef<HTMLFormElement>();

  public override render() {

    const { spec, close } = this.props;
    const { bSaving, error } = this.state;
    const { kind, book, node } = spec;
    const name = titleFor(spec);
    let actions;
    let conflict;

    if (kind === 'rename') {
      actions = <button type="button" className="bare" onClick={this.props.open.bind(null, 'archive', { book, node })}>
        <Archive/>归档</button>;
    }

    const latest = this.latest();

    if (latest) {
      if (latest.version !== this.state.version) {
        conflict = this.conflict(latest);
      }
    }

    return <Frame title={titles.get(kind) ?? '编辑'} close={close}>
      <form ref={this.form} onKeyDown={this.keyboard.bind(this)}>
        <div className="cm-form">{this.fields(name)}</div>
        {error && <p role="alert" className="alert">{error}</p>}
        {conflict}
        <div className="buttons">{actions}<span className="spacer"/>
          <button type="button" onClick={close}>取消</button>
          <button type="button" disabled={bSaving} onClick={this.submit.bind(this)} className={kind === 'trash' ? 'danger' : 'primary'}>
            <Check/>{labels.get(kind)}</button>
        </div>
      </form>
    </Frame>;
  }

  private initialVersion() {

    const { book } = this.props.spec;
    return book ? book.version : 0;
  }

  private latest() {

    const { book } = this.props.spec;
    let latest;

    if (book) {
      latest = this.props.snapshot.library.records.find(matchesId.bind(null, book.id));
    }

    return latest;
  }

  private conflict(latest: Summary) {

    const { book } = this.props.snapshot.library;
    const { spec } = this.props;
    let detail = latest.name;

    if (book) {
      if (book.id === latest.id) {
        detail = book.name + ' · ' + book.description;

        if (spec.decision) {
          const updated = book.decisions.find(matchesId.bind(null, spec.decision.id));

          if (updated) {
            detail = updated.text + ' · ' + updated.state;
          }
        }
      }
    }

    let resolve;

    if (['rename', 'decision'].includes(spec.kind)) {
      resolve = <button type="button" onClick={this.compare.bind(this, latest.version)}>已核对，保留我的输入</button>;
    }

    return <div className="cm-warning">
      另一端已更新到 v{latest.version}。当前内容为「{detail}」。请核对后再保存，或关闭后重新打开。
      {resolve}
    </div>;
  }

  private compare(version: number) {

    this.setState({ version, error: '' });
  }

  private fields(name: string): ReactNode {

    const { spec, snapshot } = this.props;
    const { kind, book, node } = spec;
    let body;

    if (kind === 'new' || kind === 'rename') {
      let description;
      const full = snapshot.library.book;

      if (!node) {
        if (kind === 'new') {
          description = <label>需求说明<textarea name="description" rows={5} maxLength={16000}
            placeholder="目标、使用场景与边界条件"/></label>;
        } else if (full && book) {
          if (full.id === book.id) {
            description = <label>需求说明<textarea name="description" rows={5} maxLength={16000}
              defaultValue={full.description}/></label>;
          }
        }
      }

      body = <>
        <label>{node ? '会话名称' : '需求名称'}<input name="name" required maxLength={80} defaultValue={name}/></label>
        {description}
        {kind === 'new' && <small>创建后会自动打开第一条讨论会话。</small>}
      </>;
    } else if (kind === 'session') {
      const stage = spec.stage ?? '讨论';
      const initial = spec.quote ? spec.quote.slice(0, 28) : '新' + stage + '会话';
      body = <>
        {node && <small>来源会话　{node.name}</small>}
        {spec.quote && <blockquote>{spec.quote}</blockquote>}
        <label>会话阶段<select name="stage" disabled={Boolean(spec.stage)} defaultValue={stage}>{stages.map(option)}</select></label>
        <label>会话名称<input name="name" maxLength={80} required defaultValue={initial}/></label>
      </>;
    } else if (kind === 'decision') {
      body = this.decisionFields();
    } else if (kind === 'task') {
      body = this.taskFields();
    } else if (kind === 'confirm') {
      body = this.confirmFields();
    } else if (book) {
      const id = node ? node.id : '';
      const list = subtree(book, id);
      let note = '将保留父子关系、草稿和记录。不会启动任务。';

      if (kind === 'disable') {
        note = '会话将变为只读并立即请求暂停所有运行项。重新启用后，需手动继续执行。';
      } else if (kind === 'synchronize') {
        note = '将这条结论写入当前计划草稿，保留已确认的版本。';
      }

      body = <>
        <strong>{name}</strong>
        <p>{note}</p>
        {['archive', 'trash', 'restore'].includes(kind) && <small>涉及 {list.length} 个会话 · {list.map(nodeLabel).join('、')}</small>}
        {kind === 'restore' && <small>同时恢复必要的上级节点。</small>}
        {spec.quote && <blockquote>{spec.quote}</blockquote>}
      </>;
    }

    return body;
  }

  private decisionFields() {

    const { decision, node } = this.props.spec;
    const status = decision ? decision.state : '待确认';
    const text = decision ? decision.text : '';
    let bPublic = !node;

    if (decision) {
      bPublic = decision.bPublic;
    }

    return <>
      <label>决定内容<textarea name="text" required maxLength={4000} defaultValue={text}/></label>
      <label>当前状态<select name="state" defaultValue={status}>{outcomes.map(option)}</select></label>
      <label className="cm-check"><input type="checkbox" name="public" defaultChecked={bPublic}/>
        设为需求级决定，确认后所有分支可读</label>
      <small>确认决定不会批准执行。</small>
    </>;
  }

  private taskFields() {

    const { task, node } = this.props.spec;
    const { book } = this.props.snapshot.library;
    const choices = [];

    if (book && node) {
      for (const item of book.decisions) {
        if (stateOf(book, item.owner) === 'trash') {
          continue;
        }

        if (item.owner !== node.id) {
          if (!item.bPublic) {
            continue;
          }
        }

        choices.push(this.decisionChoice(item));
      }
    }

    return <>
      <label>任务内容<textarea required maxLength={4000} name="text" defaultValue={task ? task.text : ''}/></label>
      <label>验收条件<input name="acceptance" defaultValue={task ? task.acceptance : ''}/></label>
      {!this.props.snapshot.project.bStandalone && <label>预计文件范围<textarea name="files" rows={2}
        placeholder="项目内相对路径，每行一个文件" defaultValue={task ? task.files : ''}/></label>}
      <label>依赖任务<input name="needs" placeholder="例如 T01、T02" defaultValue={task ? task.needs.join('、') : ''}/></label>
      {choices.length > 0 && <fieldset><legend>关联决定</legend>{choices}</fieldset>}
    </>;
  }

  private decisionChoice(item: Decision) {

    const { task } = this.props.spec;
    let bChecked = false;

    if (task) {
      bChecked = task.decisions.includes(item.id);
    }

    return <label key={item.id} className="cm-check">
      <input type="checkbox" name="decision" value={item.id} defaultChecked={bChecked}/>{item.text} · {item.state}
    </label>;
  }

  private confirmFields() {

    const { node } = this.props.spec;
    const book = this.props.snapshot.library.book;
    let plan;

    if (book && node) {
      plan = book.sessions.find(matchesId.bind(null, node.id));
    }

    const rows = [];

    if (plan) {
      for (const task of plan.plan.tasks) {
        rows.push(<div className="cm-card" key={task.code}>
          <strong>{task.code}　{task.text}</strong>
          <small>验收　{task.acceptance || '未填写'}　范围　{task.files || '未填写'}</small>
          {!!task.needs.length && <small>依赖　{task.needs.join('、')}</small>}
          {book && linkedDecisions(book, task)}
        </div>);
      }

      for (const note of plan.plan.conclusions) {
        rows.push(<blockquote key={note.id}>{note.text}</blockquote>);
      }
    }

    return <><p>只保存当前版本并创建执行子会话。
      {this.props.snapshot.project.bStandalone && '升级为目录项目后可启动任务。'}
      {!this.props.snapshot.project.bStandalone && '需要时再勾选任务并启动。'}</p>{rows}</>;
  }

  private keyboard(event: KeyboardEvent<HTMLFormElement>) {

    if (event.target instanceof HTMLInputElement) {
      if (event.key === 'Enter') {
        if (!event.nativeEvent.isComposing) {
          event.preventDefault();

          if (event.isTrusted) {
            void this.save();
          }
        }
      }
    }
  }

  private submit(event: MouseEvent<HTMLButtonElement>) {

    if (event.isTrusted) {
      void this.save();
    }
  }

  // 内嵌页不依赖宿主授予原生表单提交权限。保留浏览器的字段校验。
  private async save() {

    const element = this.form.current;

    if (element) {
      if (!this.state.bSaving) {
        if (element.reportValidity()) {
          await this.write(new FormData(element));
        }
      }
    }
  }

  private async write(form: FormData) {

    const { spec, call, close } = this.props;
    const { book, kind } = spec;
    this.setState({ bSaving: true, error: '' });

    try {
      await call({
        op: 'change', id: crypto.randomUUID(), action: kind, requirement: book ? book.id : '',
        version: this.state.version, ...values(form, spec),
      });
      close();
    } catch (error) {
      this.setState({ error: errorText(error), bSaving: false });
    }
  }
}

function nodeLabel(node: { name: string; created: number }) {

  return node.name + ' (' + dateText(node.created) + ')';
}
