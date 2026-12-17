import { Component, createRef, type ChangeEvent, type MouseEvent } from 'react';
import { AppWindow, ArrowDownWideNarrow, ChevronDown, Ellipsis, Plus, Search, Settings2, SlidersHorizontal, X, Inbox } from 'lucide-react';
import type { Owned } from './manager';
import { Phase, Runtime, SessionTime, workspaceLabel, highlighted, isTemporaryWorkspace } from './format';
import { defaultQuery, SORT_NAMES, type Summary } from '../../packages/protocol/types';
import logo from '../../plugins/codex-hub/assets/logo.svg';

export class Sidebar extends Component<Owned> {
  private readonly list = createRef<HTMLDivElement>();

  private readonly input = createRef<HTMLInputElement>();

  public focusSearch() {

    if (this.input.current) {
      this.input.current.focus();
    }
  }

  public top() {

    if (this.list.current) {
      this.list.current.scrollTop = 0;
    }
  }

  public override render() {

    const { host } = this.props;
    const { catalog, search, page, query, bLoading } = host.state;
    let status = '本机 · ' + catalog.count + ' 条会话';

    if (catalog.bScanning) {
      status = '正在同步…';

      if (catalog.totalFiles) {
        status = '正在同步 ' + (catalog.checkedFiles ?? 0) + '/' + catalog.totalFiles;
      }
    }

    const bCreated = Boolean(query.createdSince || query.createdUntil);
    const bActivated = Boolean(query.since || query.until);
    const filterCount = Object.keys(query.facets).length + Number(bCreated) + Number(bActivated);
    const contexts: React.ReactNode[] = [];
    const temporary: React.ReactNode[] = [];

    for (const name of catalog.facets.mainWorkspace ?? []) {
      const options = isTemporaryWorkspace(name) ? temporary : contexts;
      options.push(<option key={name} value={'main/' + name}>{name || '未知'}</option>);
    }

    if (temporary.length) {
      contexts.push(<optgroup key="temporary-paths" label="临时目录">{temporary}</optgroup>);
    }

    const sorts = [];

    for (const [value, label] of Object.entries(SORT_NAMES)) {
      sorts.push(<option key={value} value={value}>{label}</option>);
    }

    const rows = [];

    for (const item of page.sessions) {
      rows.push(this.row(item));
    }

    return <aside className="sidebar" aria-label="会话列表">
      <header className="brand">
        <img src={logo} width="31" height="31" alt=""/>
        <h1>Codex Hub</h1>
        {catalog.bDemo && <small className="demo">演示</small>}
        <span className="grow"/>
        {host.api.bEmbedded && <button className="bare popout" aria-label="在独立窗口打开"
          title="独立窗口 · 只显示 Codex Hub" onClick={this.popout.bind(this)}><AppWindow size={18}/><span>独立窗口</span></button>}
        <button className="bare" aria-label="设置与同步" title="设置与同步" onClick={this.settings.bind(this)}><Settings2 size={19}/></button>
        <button className="primary compact" aria-label="新建会话" title="新建会话" onClick={this.create.bind(this)}><Plus size={20}/></button>
      </header>
      <div className="searchbar">
        <label className="search">
          <Search size={17}/>
          <input value={search} placeholder="搜索会话、消息或文件" aria-label="搜索会话、消息或文件"
            onChange={this.search.bind(this)} ref={this.input}/>
          {search ? <button className="bare" aria-label="清空搜索" onClick={this.clear.bind(this)}><X size={15}/></button> : <kbd>Ctrl K</kbd>}
        </label>
        <button className={filterCount ? 'filter active' : 'filter'} title="筛选条件" aria-label="筛选条件"
          onClick={this.filters.bind(this)}><SlidersHorizontal size={17}/>{filterCount > 0 && <i/>}</button>
      </div>
      <div className="scope-line">
        <label className="select scope">
          <b>{this.scopeLabel()}</b><ChevronDown size={14}/>
          <select value={this.scopeValue()} onChange={this.scopeChanged.bind(this)} aria-label="主工作区">
            <option value="">全部工作区</option>
            {this.scopeValue() === 'many' && <option value="many" disabled>多个工作区</option>}
            {contexts}
          </select>
        </label>
        <span className="count">{page.total}</span>
        <span className="grow"/>
        <label className="select sort" title="排序方式">
          <ArrowDownWideNarrow size={15}/>{SORT_NAMES[query.sort]}
          <select value={query.sort} aria-label="排序方式" onChange={this.sort.bind(this)}>{sorts}</select>
        </label>
      </div>
      <div className="sessions" ref={this.list}>
        {rows}
        {!bLoading && page.total === 0 && <div className="empty">
          <Inbox size={30}/>
          <strong>{catalog.bScanning ? '正在读取本机会话' : '没有找到会话'}</strong>
          {catalog.count ? <button onClick={this.reset.bind(this)}>清除搜索和筛选</button>
            : <button onClick={this.settings.bind(this)}>查看数据源与同步</button>}
        </div>}
        {page.total > rows.length && <button className="more" onClick={host.loadMore.bind(host)}>加载更多会话</button>}
      </div>
      <footer><span className={'sync-dot' + (catalog.bScanning ? ' pulse' : '')}/>
        {status}
        <span className="grow"/><button className="bare caption" onClick={this.saves.bind(this)}>已保存的筛选</button>
      </footer>
    </aside>;
  }

  private row(item: Summary) {

    const { host } = this.props;
    const { detail, query, pendingId } = host.state;
    const currentId = detail ? detail.session.id : '';
    const bSelected = (pendingId ?? currentId) === item.id;
    const workspace = item.mainWorkspace ?? item.cwd;

    return <div key={item.id} className={'session' + (bSelected ? ' selected' : '')}>
      <button className="session-body" onClick={this.open.bind(this, item)} onContextMenu={this.menu.bind(this, item)}
        aria-current={bSelected} title={item.title}>
        <span className="session-data">
          <span className="row-name">
            <SessionTime value={item.created} label="创建时间"/>
            <Phase value={item.phase}/>
            <strong>{highlighted(item.title, query.q)}</strong>
          </span>
          <span className="row-activity">
            <Runtime value={item.runtime} time={item.confirmed}/>
            <SessionTime value={item.lastAt} label="激活时间"/>
          </span>
          <span className="meta">
            <span className="source" title="会话来源">{item.source || '未知'}</span>
            <span className="workspace" title={'主工作区 · ' + (workspace || '未知')}>{workspaceLabel(workspace)}</span>
          </span>
        </span>
      </button>
      <button className="row-menu bare" aria-label={'更多操作 · ' + item.title}
        onClick={this.menu.bind(this, item)}><Ellipsis size={17}/></button>
    </div>;
  }

  private scopeValue() {

    const values = this.props.host.state.query.facets.mainWorkspace ?? [];
    let value = '';

    if (values.length === 1) {
      value = 'main/' + values[0];
    } else if (values.length > 1) {
      value = 'many';
    }

    return value;
  }

  private scopeLabel() {

    const values = this.props.host.state.query.facets.mainWorkspace ?? [];
    let label = '全部工作区';

    if (values.length === 1) {
      label = workspaceLabel(values[0]);
    } else if (values.length > 1) {
      label = values.length + ' 个工作区';
    }

    return label;
  }

  private scopeChanged(event: ChangeEvent<HTMLSelectElement>) {

    const { host } = this.props;
    const { query } = host.state;
    const { value } = event.target;
    const facets = { ...query.facets };

    if (value) {
      facets.mainWorkspace = [value.slice(5)];
    } else {
      delete facets.mainWorkspace;
    }

    host.setQuery({ ...query, facets });
  }

  private sort(event: ChangeEvent<HTMLSelectElement>) {

    const { host } = this.props;
    host.setQuery({ ...host.state.query, sort: event.target.value });
  }

  private open(item: Summary) {

    void this.props.host.select(item);
  }

  private menu(item: Summary, event: MouseEvent) {

    this.props.host.menu(item, event);
  }

  private clear() {

    this.props.host.search('');
  }

  private reset() {

    this.props.host.setQuery(defaultQuery());
  }

  private search(event: ChangeEvent<HTMLInputElement>) {

    this.props.host.search(event.target.value);
  }

  private async popout() {

    const { host } = this.props;
    const { detail } = host.state;

    try {
      const args = detail ? { id: detail.session.id } : {};
      await host.api.call('local_window', args);
      host.notify('已请求打开独立窗口');
    } catch (error) {
      host.warn(error);
    }
  }

  private settings() {

    this.props.host.open('settings');
  }

  private filters() {

    this.props.host.open('filters');
  }

  private saves() {

    this.props.host.open('saved');
  }

  private create() {

    this.props.host.open('new');
  }
}
