import { Component, type ReactNode } from 'react';
import {
  Archive, ChevronsDownUp, ChevronsUpDown, ChevronDown, ChevronRight, MoreHorizontal,
  Plus, Power, RotateCcw, Trash2, X,
} from 'lucide-react';
import {
  lineage, liveChildOf, phaseOf, stateOf, type Summary, type NodeInfo,
} from '../../../packages/chatmanager/records';
import { dateText, sessionClass, switchMember, timeText, type Controls } from './controls';

interface TreeProps extends Controls {
  close: () => void;
}

interface Expansion {
  expanded: string[];

  folded: string[];

  group: string;
}

export class Tree extends Component<TreeProps, Expansion> {
  public override state: Expansion = { expanded: [], folded: [], group: 'live' };

  public override componentDidMount() {

    this.reveal();
  }

  public override componentDidUpdate(old: TreeProps) {

    const { focus } = this.props.snapshot.library;

    if (focus.cursor !== old.snapshot.library.focus.cursor) {
      if (focus.session) {
        this.reveal();
      } else if (this.state.group !== 'live') {
        if (focus.requirement) {
          this.reveal();
        }
      }
    }
  }

  public override render() {

    const { open, close } = this.props;
    const { group } = this.state;
    const rows: ReactNode[] = [];

    for (const book of this.props.snapshot.library.records) {
      if (group === 'live') {
        if (book.state === 'live') {
          rows.push(this.bookRow(book));
        }
      } else if (book.state === group) {
        rows.push(this.recover(book));
      }

      if (group !== 'live') {
        for (const node of book.sessions) {
          if (node.state === group) {
            rows.push(this.recover(book, node));
          }
        }
      }
    }

    let hint = '暂无需求，从上方新建一个需求。';

    if (group !== 'live') {
      hint = '这里还没有记录。';
    }

    return <nav className="cm-tree" aria-label="需求列表">
      <div className="cm-tree-top">
        <button className="primary" onClick={open.bind(null, 'new', {})}><Plus/>新建需求</button>
        <button title="收起需求列表" className="bare" onClick={close}><X/></button>
      </div>
      <div className="cm-tree-tools">
        <button className="bare" aria-pressed={group === 'live'} onClick={this.group.bind(this, 'live')}>需求列表</button>
        <span className="spacer"/>
        <button className="bare" title="全部收起" onClick={this.expand.bind(this, false)}><ChevronsDownUp/></button>
        <button className="bare" title="全部展开" onClick={this.expand.bind(this, true)}><ChevronsUpDown/></button>
      </div>
      <div className="cm-tree-scroll">
        {rows}
        {!rows.length && <p className="muted">{hint}</p>}
      </div>
      <div className="cm-tree-tools cm-bottom">
        <button className="bare" aria-pressed={group === 'archive'} onClick={this.group.bind(this, 'archive')}>
          <Archive/>已归档</button>
        <button className="bare" aria-pressed={group === 'trash'} onClick={this.group.bind(this, 'trash')}>
          <Trash2/>回收站</button>
      </div>
    </nav>;
  }

  private group(group: string) {

    const next = group === this.state.group ? 'live' : group;
    this.setState({ group: next });
  }

  private reveal() {

    const { focus, book } = this.props.snapshot.library;

    if (book) {
      const expanded = new Set(this.state.expanded);
      const folded = new Set(this.state.folded);
      expanded.add(book.id);

      for (const node of lineage(book, focus.session)) {
        folded.delete(node.id);
      }

      this.setState({ expanded: [...expanded], folded: [...folded], group: 'live' });
    }
  }

  private expand(bExpand: boolean) {

    const expanded = [];

    if (bExpand) {
      for (const record of this.props.snapshot.library.records) {
        expanded.push(record.id);
      }
    }

    this.setState({ expanded, folded: [], group: 'live' });
  }

  private select(book: Summary) {

    this.setState({ expanded: switchMember(this.state.expanded, book.id) });
    this.props.navigate(book.id, '', '');
  }

  private flip(node: string) {

    this.setState({ folded: switchMember(this.state.folded, node) });
  }

  private recover(book: Summary, node?: NodeInfo) {

    let name = book.name;
    let id = book.id;

    if (node) {
      id = node.id;
      name = book.name + ' / ' + node.name;
    }

    return <div key={id} className="cm-restore">
      <span>{name}</span>
      <button title={'恢复 ' + name} onClick={this.props.open.bind(null, 'restore', { book, node })}>
        <RotateCcw/>恢复</button>
    </div>;
  }

  private bookRow(book: Summary) {

    const { open, snapshot } = this.props;
    const bSelected = book.id === snapshot.library.focus.requirement;
    const bOpen = this.state.expanded.includes(book.id);

    return <div key={book.id} className="cm-branch">
      <div data-current={bSelected} className="cm-book">
        <button className="cm-book-main" aria-expanded={bOpen} onClick={this.select.bind(this, book)}>
          {bOpen ? <ChevronDown/> : <ChevronRight/>}
          <b title={book.name}>{book.name}</b>
          <time title={'最近修改 ' + dateText(book.modified)}>{timeText(book.modified)}</time>
          <small title={'创建时间 ' + dateText(book.created)}>{dateText(book.created)}<em>{phaseOf(book)}</em></small>
        </button>
        <button title="需求操作" className="bare tree-action" onClick={open.bind(null, 'rename', { book })}>
          <MoreHorizontal/></button>
        <button title={'移入回收站 ' + book.name} className="bare tree-action" onClick={open.bind(null, 'trash', { book })}>
          <X/></button>
      </div>
      {bOpen && <div className="cm-children">
        {this.nodes(book, '')}
        <button className="bare" onClick={open.bind(null, 'session', { book })}><Plus/>新建会话</button>
      </div>}
    </div>;
  }

  private nodes(book: Summary, parent: string): ReactNode[] {

    const { open, navigate, snapshot } = this.props;
    const rows = [];

    for (const node of book.sessions) {
      if (node.parent !== parent) {
        continue;
      }

      if (stateOf(book, node.id) !== 'live') {
        continue;
      }

      const bParent = book.sessions.some(liveChildOf.bind(null, node.id));
      const bOpen = !this.state.folded.includes(node.id);
      const label = node.bEnabled ? '禁用' : '启用';
      const action = node.bEnabled ? 'disable' : 'enable';
      rows.push(<div key={node.id}>
        <div className="cm-node" data-current={node.id === snapshot.library.focus.session} data-disabled={!node.bEnabled}>
          {bParent ? <button className="bare" title={bOpen ? '折叠分支' : '展开分支'} onClick={this.flip.bind(this, node.id)}>
            {bOpen ? <ChevronDown/> : <ChevronRight/>}</button> : <i/>}
          <button className="node-link" title={node.name} onClick={navigate.bind(null, book.id, node.id, '')}>
            <em className={sessionClass(node.stage)}>{node.stage}</em><span>{node.name}</span>
            {node.activity && <small className="cm-activity" data-job={node.activity}>{node.activity}</small>}
          </button>
          <button title={label + ' ' + node.name} className="bare tree-action" onClick={open.bind(null, action, { book, node })}>
            <Power/></button>
          <button title={'移入回收站 ' + node.name} className="bare tree-action"
            onClick={open.bind(null, 'trash', { book, node })}><X/></button>
        </div>
        {bParent && bOpen && <div className="cm-children">{this.nodes(book, node.id)}</div>}
      </div>);
    }

    return rows;
  }
}
