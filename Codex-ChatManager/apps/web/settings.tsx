import { Component, type ChangeEvent, type FormEvent } from 'react';
import { RefreshCw, Plus } from 'lucide-react';
import type { Owned } from './manager';
import type { Roots } from '../../packages/protocol/types';

export class Settings extends Component<Owned> {
  public override state = { kind: 'workspace', name: '', roots: '', bSyncing: false, bConfirm: false };

  public override render() {

    const { host } = this.props;
    const { catalog } = host.state;
    const { name, roots, kind, bSyncing, bConfirm } = this.state;
    const descriptions = [];
    const items = [];
    const groups = kind === 'workspace' ? catalog.workspaces : catalog.projects;

    for (const item of catalog.diagnostics) {
      descriptions.push(<li key={item}>{item}</li>);
    }

    for (const item of groups) {
      items.push(<button type="button" key={item.name} className="chip" aria-pressed={name === item.name}
        onClick={this.choose.bind(this, item)}>{item.name}</button>);
    }

    return <div className="dialog-body settings">
      <label className="appearance">外观
        <select aria-label="外观" defaultValue={host.api.appearance.choice} onChange={this.switchTheme.bind(this)}>
          <option value="auto">{host.api.bEmbedded ? '跟随 Codex' : '跟随系统'}</option>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
        </select>
      </label>
      <hr/>
      <h3>本机数据源</h3>
      <p className="help">{catalog.bDemo ? '演示环境仅包含合成数据。' : '仅查看本机 Codex 目录，整理信息和草稿保存在 Hub。'}</p>
      <ul>{descriptions}</ul>
      {!catalog.bDemo && <button disabled={bSyncing} onClick={this.rescan.bind(this)}>
        <RefreshCw size={15} className={bSyncing ? 'spin' : ''}/>重新同步
      </button>}
      <button className="bare" onClick={this.batch.bind(this)}>批量设置初始阶段</button>
      <hr/>
      <h3>目录映射</h3>
      <p className="help">同一个 Shared 目录可以同时加入多个工作区。修改已有映射时，先点选名称。删除映射保留全部会话。</p>
      <div className="tabs">
        <button aria-pressed={kind === 'workspace'} onClick={this.kind.bind(this, 'workspace')}>工作区</button>
        <button aria-pressed={kind === 'project'} onClick={this.kind.bind(this, 'project')}>项目</button>
      </div>
      <div className="chips">{items}
        <button className="chip" onClick={this.kind.bind(this, kind)}><Plus size={14}/>新增</button>
      </div>
      <form onSubmit={this.save.bind(this)}>
        <label className="field">名称<input required value={name} maxLength={96} onChange={this.field.bind(this, 'name')} /></label>
        <label className="field">根目录，每行一个
          <textarea required rows={3} placeholder={'D:/Client\nD:/Shared'} value={roots} onChange={this.field.bind(this, 'roots')}/>
        </label>
        <div className="actions">
          <button className="primary" type="submit">保存映射</button>
          {this.exists(groups) && <button type="button" onClick={this.remove.bind(this)}>删除映射</button>}
        </div>
      </form>
      {!host.api.bEmbedded && !catalog.bDemo && <>
        <hr/>
        <h3>缓存管理</h3>
        <p className="help">清除当前数据源的消息索引与所有草稿，保留阶段历史、标签和映射。再次同步后会重建索引。</p>
        <button className="danger" onClick={this.clear.bind(this)}>{bConfirm ? '确认清除索引和草稿' : '清除本机缓存'}</button>
      </>}
    </div>;
  }

  private switchTheme(event: ChangeEvent<HTMLSelectElement>) {

    this.props.host.api.appearance.choose(event.currentTarget.value);
  }

  private exists(groups: Roots[]) {

    let bFound = false;

    for (const group of groups) {
      if (group.name === this.state.name) {
        bFound = true;
        break;
      }
    }

    return bFound;
  }

  private batch() {

    this.props.host.open('batch');
  }

  private kind(kind: string) {

    this.setState({ kind, name: '', roots: '' });
  }

  private choose(item: Roots) {

    this.setState({ name: item.name, roots: item.roots.join('\n') });
  }

  private field(key: string, event: ChangeEvent) {

    const target = event.target as HTMLInputElement;

    if (key === 'name') {
      this.setState({ name: target.value });
    } else {
      this.setState({ roots: target.value });
    }
  }

  private save(event: FormEvent) {

    event.preventDefault();
    const { name, kind } = this.state;
    const roots = [];

    for (const path of this.state.roots.split('\n')) {
      if (path.trim()) {
        roots.push(path.trim());
      }
    }

    if (roots.length) {
      void this.props.host.mutate('hub_roots', { name, roots, kind }, '已保存目录映射');
    }
  }

  private remove() {

    const { name, kind } = this.state;
    void this.props.host.mutate('hub_roots', { name, kind, roots: [] }, '已移除映射');
  }

  private async rescan() {

    const { host } = this.props;
    this.setState({ bSyncing: true });

    try {
      await host.api.call('hub_sync');
      await host.refresh();
      host.notify('同步完成');
    } catch (error) {
      host.warn(error);
    } finally {
      this.setState({ bSyncing: false });
    }
  }

  private async clear() {

    const { host } = this.props;

    if (this.state.bConfirm) {
      try {
        await host.api.call('hub_clear', { confirm: '清除本机索引和草稿' });
        host.setQuery(host.state.query);
        host.notify('已清除缓存和草稿');
      } catch (error) {
        host.warn(error);
      }
    } else {
      this.setState({ bConfirm: true });
    }
  }
}
