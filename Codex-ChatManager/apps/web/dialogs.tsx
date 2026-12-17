import { Component, createRef, type FormEvent, type ReactNode } from 'react';
import {
  Archive, ArchiveRestore, CheckCheck, Clipboard, Download, FileText, FolderOpen, Info, ListChecks,
  Pencil, Pin, PinOff, Tag, Terminal, X, GitFork, type LucideIcon,
} from 'lucide-react';
import { type Summary, type Detail } from '../../packages/protocol/types';
import { nextPhases, phases } from '../../packages/workflow';
import { Settings } from './settings';
import { Filters, Saved } from './filters';
import { facetName, fullTime, Phase } from './format';
import type { Owned } from './manager';
import { CreateSession } from './composer';

interface Target extends Owned {
  item: Summary;
}

interface ExportResult {
  markdown: string;

  riskCount: number;

  bMore: boolean;

  next: number;
}

const titles: Record<string, string> = {
  settings: '设置与同步', filters: '筛选条件', saved: '常用筛选', phase: '任务阶段', edit: '整理会话',
  export: '导出 Markdown', info: '会话信息', new: '新建会话', batch: '批量初始化',
};

export function resumeCommand(id: string) {

  return 'codex resume ' + id;
}

export class Menu extends Component<Owned> {
  public override render() {

    const { host } = this.props;
    const { target, x, y } = host.state;
    let result: ReactNode = null;

    if (target) {
      const pin = target.bPinned ? PinOff : Pin;
      const archive = target.bArchived ? ArchiveRestore : Archive;
      const bLocal = host.api.bEmbedded ? false : !host.state.catalog.bDemo;
      result = <>
        <button className="menu-cover" aria-label="关闭菜单" onClick={host.dismiss.bind(host)}/>
        <div className="menu" role="menu" style={{ left: x, top: y }}>
          {this.action(Pencil, '修改别名', 'edit')}
          {this.action(pin, target.bPinned ? '取消置顶' : '置顶', 'pin')}
          {this.action(CheckCheck, '标为已读', 'read')}
          {this.action(Tag, '标签与备注', 'edit')}
          {this.action(ListChecks, '更改任务阶段', 'phase')}
          {this.action(archive, target.bArchived ? '取消归档' : '归档', 'archive')}
          <div className="menu-note">以上操作仅在 Hub 生效</div>
          {this.action(Clipboard, '复制会话 ID', 'id')}
          {this.action(Terminal, '复制恢复命令', 'resume')}
          {!host.state.catalog.bDemo && target.cwd && this.action(GitFork, '创建独立分支', 'new')}
          {bLocal && target.cwd && this.action(FolderOpen, '打开工程目录', 'project')}
          {bLocal && target.path && this.action(FileText, '定位记录文件', 'reveal')}
          {this.action(Download, '导出 Markdown', 'export')}
          {this.action(Info, '会话信息', 'info')}
        </div>
      </>;
    }

    return result;
  }

  private action(Icon: LucideIcon, label: string, name: string) {

    return <button role="menuitem" onClick={this.run.bind(this, name)}><Icon size={16}/>{label}</button>;
  }

  private async run(name: string) {

    const { host } = this.props;
    const item = host.state.target;

    if (item) {
      await this.runFor(item, name);
    }
  }

  private async runFor(item: Summary, name: string) {

    const { host } = this.props;
    const id = item.id;
    host.dismiss();

    try {
      switch (name) {
        case 'pin':
          await host.mutate('pin_session', { id, bPinned: !item.bPinned }, item.bPinned ? '已取消置顶' : '已置顶');
          break;

        case 'read': {
          const { messages } = await host.api.call<Detail>('get_session', { id, limit: 1 });
          const cursor = messages.length ? messages[0].seq : -1;
          await host.mutate('hub_edit', { id, cursor }, '已标为已读');
          break;
        }

        case 'archive':
          await host.mutate('hub_edit', { id, archive: item.bArchived ? 0 : 1 }, '已更新 Hub 归档');
          break;

        case 'id':
          await host.copy(id);
          break;

        case 'resume':
          await host.copy(resumeCommand(id), '已复制恢复命令');
          break;

        case 'reveal':
        case 'project':
          await host.api.call('local_open', { id, action: name });
          break;

        default:
          host.open(name, item);
      }
    } catch (error) {
      host.warn(error);
    }
  }
}

class ExportDialog extends Component<Target> {
  public override state = { text: '', risk: 0, bPending: true };

  public override componentDidMount() {

    void this.preview();
  }

  public override render() {

    const { text, risk, bPending } = this.state;
    return <>
      <div className="dialog-body">
        <p className="help">{bPending ? '正在准备预览…' : '检测到 ' + risk + ' 处可能的敏感内容，预览中已遮盖。请检查后保存。'}</p>
        <pre className="preview">{text}</pre>
      </div>
      <footer>
        <button onClick={this.download.bind(this, false)} disabled={bPending}>保存预览版</button>
        <button className="primary" onClick={this.download.bind(this, true)} disabled={bPending}>确认保存原文</button>
      </footer>
    </>;
  }

  private async collect(bConfirmed: boolean) {

    const { host, item } = this.props;
    let offset = 0;
    let risk = 0;
    const parts = [];
    let bMore = true;

    while (bMore) {
      const part = await host.api.call<ExportResult>('export_session', { id: item.id, offset, bConfirmed });
      risk += part.riskCount;
      parts.push(part.markdown);
      offset = part.next;
      bMore = part.bMore;
    }

    return { text: parts.join('\n'), risk };
  }

  private async preview() {

    try {
      const result = await this.collect(false);
      this.setState({ ...result, bPending: false });
    } catch (error) {
      this.props.host.warn(error);
    }
  }

  private async download(bConfirmed: boolean) {

    const { item, host } = this.props;

    try {
      let body = this.state.text;

      if (bConfirmed) {
        const result = await this.collect(true);
        body = result.text;
      }

      const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = item.id.replace(/[^a-z0-9_-]/gi, '_') + '.md';
      anchor.click();
      window.setTimeout(URL.revokeObjectURL.bind(URL, anchor.href), 10000);
      host.dismiss();
    } catch (error) {
      host.warn(error);
    }
  }
}

class Edit extends Component<Target> {
  public override render() {

    const { host, item } = this.props;
    return <form onSubmit={this.save.bind(this)}>
      <div className="dialog-body">
        <p className="help">仅保存在本机 Hub。清空别名可恢复原始标题。</p>
        <label className="field">会话别名<input name="alias" maxLength={180} defaultValue={item.title}/></label>
        <label className="field">标签，用逗号分隔<input name="tags" defaultValue={item.tags.join('，')}/></label>
        <label className="field">备注<textarea rows={4} name="note" defaultValue={item.note} maxLength={2000}/></label>
      </div>
      <footer><button type="button" onClick={host.dismiss.bind(host)}>取消</button><button className="primary">保存</button></footer>
    </form>;
  }

  private save(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();
    const { host, item } = this.props;
    const data = new FormData(event.currentTarget);
    const tags = [];

    for (const value of String(data.get('tags')).split(/[,，]/)) {
      if (value.trim()) {
        tags.push(value.trim());
      }
    }

    const patch = { id: item.id, alias: data.get('alias'), tags, note: data.get('note') };
    void host.mutate('hub_edit', patch, '已更新会话');
  }
}

class WorkflowDialog extends Component<Target> {
  public override state = { bSaving: false };

  private readonly reason = createRef<HTMLInputElement>();

  public override render() {

    const { item } = this.props;
    const options = [];

    for (const value of nextPhases(item.phase)) {
      options.push(<button disabled={this.state.bSaving} key={value} className="change"
        onClick={this.move.bind(this, value)}>{phases[value]}</button>);
    }

    return <div className="dialog-body">
      <h3>{item.title}</h3>
      <div className="current"><Phase value={item.phase}/>{item.iteration > 0 && <span>第 {item.iteration} 轮</span>}</div>
      <p className="help">{item.phase ? '只改变 Hub 的任务阶段，正在运行的任务不受影响。' : '为历史会话设置初始阶段。'}</p>
      {item.phase === 'Completed' && <p className="help">回到计划中时增加一轮。</p>}
      {options.length > 0 && <label className="field">原因（可选）<input maxLength={500} ref={this.reason}/></label>}
      <div className="chips">{options.length ? options : '已到终态，不能再变更。'}</div>
    </div>;
  }

  private async move(phase: string) {

    const { host, item } = this.props;
    const reason = this.reason.current ? this.reason.current.value : '';
    this.setState({ bSaving: true });
    await host.mutate('set_session_status', { id: item.id, expectedVersion: item.version, phase, reason }, '阶段已更新');
    this.setState({ bSaving: false });
  }
}

class Batch extends Component<Owned> {
  public override state = { bBusy: false };

  public override render() {

    const { host } = this.props;
    const rows = [];
    const options = [];

    for (const item of host.state.page.sessions) {
      if (!item.phase) {
        rows.push(<label className="batch-row" key={item.id}>
          <input type="checkbox" name="target" value={item.id}/>
          <span>{item.title}<small>{item.project} · {item.id}</small></span>
        </label>);
      }
    }

    for (const [value, label] of Object.entries(phases)) {
      options.push(<option key={value} value={value}>{label}</option>);
    }

    return <form onSubmit={this.submit.bind(this)}>
      <div className="dialog-body">
        <p className="help">只展示当前已加载且未设置阶段的会话。请选择要设置的记录，每次最多 150 条。</p>
        <label className="field">初始阶段<select aria-label="初始阶段" name="phase">{options}</select></label>
        {rows.length ? rows : '当前列表没有待初始化的会话。'}
      </div>
      <footer><button type="button" onClick={host.dismiss.bind(host)}>取消</button>
        <button disabled={this.state.bBusy || !rows.length} className="primary">为选中会话设置阶段</button></footer>
    </form>;
  }

  private async submit(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();
    const { host } = this.props;
    const form = new FormData(event.currentTarget);
    const ids = form.getAll('target');

    if (ids.length < 1 || ids.length > 150) {
      host.notify('请选择 1 至 150 条记录');
    } else {
      this.setState({ bBusy: true });
      await host.mutate('hub_initialize', { ids, phase: form.get('phase') }, '已初始化选中会话');
      this.setState({ bBusy: false });
    }
  }
}

function information(item: Summary) {

  const fields: Record<string, string> = {
    会话标识: item.id, 工作目录: item.cwd, 来源: item.source, 发起程序: item.origin,
    模型: item.model, 仓库: item.repo, 分支: item.branch, 工作树: item.worktree,
    上级会话: item.parent || '主会话', 任务阶段: facetName('phase', item.phase),
    最近确认: fullTime(item.confirmed), 创建时间: fullTime(item.created), 有效消息: fullTime(item.lastAt),
    最后更新: fullTime(item.updated), 标签: item.tags.join('、') || '无', 备注: item.note || '无',
    原生归档: item.bNativeArchived ? '已归档' : '未归档', 记录文件: item.path, 数据来源: item.sources,
  };
  const rows = [];

  for (const [key, value] of Object.entries(fields)) {
    rows.push(<div key={key}><dt>{key}</dt><dd>{value || '未知'}</dd></div>);
  }

  return <dl className="dialog-body info">{rows}</dl>;
}

export class Dialogs extends Component<Owned> {
  public override render() {

    const { host } = this.props;
    const { modal, target } = host.state;
    let body: ReactNode = null;

    if (modal === 'settings') {
      body = <Settings host={host}/>;
    } else if (modal === 'batch') {
      body = <Batch host={host}/>;
    } else if (modal === 'new') {
      body = <CreateSession host={host}/>;
    } else if (modal === 'filters') {
      body = <Filters host={host}/>;
    } else if (modal === 'saved') {
      body = <Saved host={host}/>;
    } else if (target) {
      if (modal === 'edit') {
        body = <Edit host={host} item={target}/>;
      } else if (modal === 'phase') {
        body = <WorkflowDialog host={host} item={target}/>;
      } else if (modal === 'info') {
        body = information(target);
      } else if (modal === 'export') {
        body = <ExportDialog host={host} item={target}/>;
      }
    }

    return <div className="shade">
      <button className="backdrop" aria-label="返回" onClick={host.dismiss.bind(host)}/>
      <section role="dialog" aria-modal="true" aria-label={titles[modal]} className={'dialog dialog-' + modal}>
        <header><h2>{titles[modal]}</h2><button className="bare" aria-label="关闭" onClick={host.dismiss.bind(host)}><X size={19}/></button></header>
        {body}
      </section>
    </div>;
  }
}
