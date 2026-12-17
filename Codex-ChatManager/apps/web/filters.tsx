import { Component, type ChangeEvent } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { defaultQuery, SESSION_FILTERS, SORT_NAMES, type Query } from '../../packages/protocol/types';
import type { Owned } from './manager';
import { facetName, isTemporaryWorkspace } from './format';

function visibleFilters(query: Query) {

  const facets: Record<string, string[]> = {};

  for (const [name, values] of Object.entries(query.facets)) {
    if (Object.hasOwn(SESSION_FILTERS, name)) {
      facets[name] = values;
    } else if (name === 'workspace') {
      facets.mainWorkspace = values;
    }
  }

  const sort = Object.hasOwn(SORT_NAMES, query.sort) ? query.sort : 'lastAt';
  return { ...defaultQuery(), ...query, facets, sort };
}

function day(timestamp: number, delta = 0) {

  let result = '';

  if (timestamp) {
    const value = new Date(timestamp);
    value.setDate(value.getDate() + delta);
    result = new Date(value.getTime() - (value.getTimezoneOffset() * 60000)).toISOString().slice(0, 10);
  }

  return result;
}

export class Filters extends Component<Owned> {
  public override state = { query: this.props.host.state.query, name: '' };

  public override render() {

    const { host } = this.props;
    const { query, name } = this.state;
    const groups = [];

    for (const [key, label] of Object.entries(SESSION_FILTERS)) {
      const picks = query.facets[key] ?? [];
      const values = new Set([...(host.state.catalog.facets[key] ?? []), ...picks]);
      const buttons: React.ReactNode[] = [];
      const temporary: React.ReactNode[] = [];

      for (const value of values) {
        let target = buttons;

        if (key === 'mainWorkspace') {
          if (isTemporaryWorkspace(value) && !picks.includes(value)) {
            target = temporary;
          }
        }

        target.push(<button className="chip" key={value} aria-pressed={picks.includes(value)}
          onClick={this.toggle.bind(this, key, value)}>{facetName(key, value)}</button>);
      }

      if (temporary.length) {
        buttons.push(<details key="temporary-paths" className="temporary-paths">
          <summary>其他临时目录（{temporary.length}）</summary>
          <div className="chips">{temporary}</div>
        </details>);
      }

      const list = <div className="chips">{buttons.length ? buttons : <span className="help">暂无可选项</span>}</div>;

      if (key === 'mainWorkspace' || key === 'repo') {
        const selected = picks.length ? picks.map(facetName.bind(null, key)).join('、') : '全部';
        groups.push(<details key={key} className="group choices">
          <summary><b>{label}</b><span title={selected}>{selected}</span></summary>{list}
        </details>);
      } else {
        groups.push(<div key={key} className="group"><b>{label}</b>{list}</div>);
      }
    }

    const bInvalid = this.invalidRange(query.createdSince, query.createdUntil) || this.invalidRange(query.since, query.until);

    return <>
      <div className="dialog-body">
        {this.range('会话创建时间', true)}
        {this.range('会话激活时间', false)}
        {bInvalid && <p role="alert">结束日期不能早于开始日期。</p>}
        {groups}
        <details className="save-option">
          <summary>保存为常用筛选</summary>
          <label className="field">筛选名称
            <input placeholder="例如，等待验收" value={name} maxLength={96} onChange={this.nameChanged.bind(this)}/>
          </label>
        </details>
      </div>
      <footer>
        <button className="bare" onClick={this.reset.bind(this)}>重置</button>
        <span className="grow"/>
        <button onClick={host.dismiss.bind(host)}>取消</button>
        <button className="primary" disabled={bInvalid} onClick={this.apply.bind(this)}>{name.trim() ? '保存并应用' : '应用筛选'}</button>
      </footer>
    </>;
  }

  private range(label: string, bCreated: boolean) {

    const { query } = this.state;
    const start = bCreated ? 'createdSince' : 'since';
    const end = bCreated ? 'createdUntil' : 'until';

    return <div className="group date-range">
      <b>{label}</b>
      <div className="dates">
        <input aria-label={label + '开始日期'} type="date" value={day(query[start])} onChange={this.date.bind(this, start)}/>
        <span>至</span>
        <input aria-label={label + '结束日期'} type="date" value={day(query[end], -1)} onChange={this.date.bind(this, end)}/>
      </div>
    </div>;
  }

  private invalidRange(start: number, end: number) {

    return end > 0 && start >= end;
  }

  private toggle(field: string, value: string) {

    const { query } = this.state;
    const facets = { ...query.facets };
    const chosen = new Set(facets[field] ?? []);

    if (chosen.has(value)) {
      chosen.delete(value);
    } else {
      chosen.add(value);
    }

    if (chosen.size) {
      facets[field] = [...chosen];
    } else {
      delete facets[field];
    }

    this.setState({ query: { ...query, facets } });
  }

  private date(key: string, event: ChangeEvent<HTMLInputElement>) {

    let time = 0;

    if (event.target.value) {
      const date = new Date(event.target.value + 'T00:00:00');

      if (key === 'until' || key === 'createdUntil') {
        date.setDate(date.getDate() + 1);
      }

      time = date.getTime();
    }

    this.setState({ query: { ...this.state.query, [key]: time } });
  }

  private nameChanged(event: ChangeEvent<HTMLInputElement>) {

    this.setState({ name: event.target.value });
  }

  private reset() {

    this.setState({ query: defaultQuery(), name: '' });
  }

  private async apply() {

    const { name, query } = this.state;
    const { host } = this.props;
    let bApply = true;

    if (name.trim()) {
      bApply = await host.mutate('hub_preset', { name, query, bRemove: false });
    }

    if (bApply) {
      host.setQuery(query);
    }
  }
}

export class Saved extends Component<Owned> {
  public override render() {

    const { host } = this.props;
    const rows = [];
    const builtins: Record<string, Record<string, string[]>> = {
      我的待办: { phase: ['Discussing', 'Planning', 'Executing'] },
      等我处理: { runtime: ['approval', 'input'] },
      等待验收: { phase: ['Completed'] },
    };

    for (const [title, facets] of Object.entries(builtins)) {
      rows.push(this.row(title, { ...defaultQuery(), facets }, false));
    }

    for (const item of host.state.catalog.saved) {
      rows.push(this.row(item.name, item.query, true));
    }

    return <div className="dialog-body">
      {rows}<button className="add-filter" onClick={this.add.bind(this)}>＋ 自定义筛选</button>
    </div>;
  }

  private row(name: string, query: Query, bCustom: boolean) {

    const { host } = this.props;
    return <div className="saved" key={String(bCustom) + name}>
      <button className="bare grow" onClick={host.setQuery.bind(host, visibleFilters(query))}>{name}<ChevronRight size={17}/></button>
      {bCustom && <button className="bare" aria-label={'删除筛选 ' + name}
        onClick={this.remove.bind(this, name, query)}><Trash2 size={16}/></button>}
    </div>;
  }

  private remove(name: string, query: Query) {

    void this.props.host.mutate('hub_preset', { name, query, bRemove: true });
  }

  private add() {

    this.props.host.open('filters');
  }
}
