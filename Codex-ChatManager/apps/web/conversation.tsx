import { Component, createRef, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { ArrowLeft, ArrowDown, ChevronDown, Ellipsis, Folder, GitBranch, LoaderCircle, MessagesSquare, SquareTerminal } from 'lucide-react';
import type { Owned } from './manager';
import type { Detail, Entry, History, Summary } from '../../packages/protocol/types';
import { clockLabel, dateLabel, facetName, fullTime, Phase, Runtime } from './format';
import { Rich, roleLabels } from './rich';
import { Composer } from './composer';

interface Moment {
  time: number;

  view: ReactNode;

  entry?: Entry;
}

function byTime(left: Moment, right: Moment) {

  return left.time - right.time;
}

function groupKind(moment: Moment) {

  let kind = '';

  if (moment.entry) {
    const { role } = moment.entry;

    if (role === 'tool' || role === 'command') {
      kind = 'tools';
    } else if (Object.hasOwn(roleLabels, role)) {
      kind = role;
    }
  }

  return kind;
}

interface ToolRunProps {
  bMatched: boolean;

  count: number;

  labels: string;

  children: ReactNode;
}

class ToolRun extends Component<ToolRunProps> {
  public override state = { bExpanded: this.props.bMatched };

  public override render() {

    const { count, labels, children } = this.props;
    const { bExpanded } = this.state;

    return <div className="tool tool-group">
      <details open={bExpanded} onToggle={this.toggle.bind(this)}>
        <summary><strong>{count} 条操作记录</strong>{labels}</summary>
        {bExpanded && children}
      </details>
    </div>;
  }

  private toggle(event: SyntheticEvent<HTMLDetailsElement>) {

    this.setState({ bExpanded: event.currentTarget.open });
  }
}

function toolGroup(group: Moment[], anchor: number) {

  const counts = new Map<string, number>();
  const children = [];
  let bMatched = false;

  for (const moment of group) {
    if (moment.entry) {
      const { role, seq } = moment.entry;
      counts.set(role, (counts.get(role) ?? 0) + 1);
      children.push(moment.view);

      if (seq === anchor) {
        bMatched = true;
      }
    }
  }

  const labels = [];

  for (const [role, count] of counts) {
    labels.push(roleLabels[role] + ' ' + count);
  }

  const last = group[group.length - 1].entry;
  const key = last ? last.seq : 0;

  return <ToolRun key={'run-' + key + '-' + anchor} count={group.length} labels={labels.join(' · ')} bMatched={bMatched}>
    {children}
  </ToolRun>;
}

function timelineViews(moments: Moment[], anchor: number) {

  const views = [];
  let index = 0;

  while (index < moments.length) {
    const start = index;
    const kind = groupKind(moments[start]);
    index += 1;

    if (kind) {
      while (index < moments.length) {
        if (groupKind(moments[index]) !== kind) {
          break;
        }

        index += 1;
      }
    }

    if (index - start > 1) {
      views.push(toolGroup(moments.slice(start, index), anchor));
    } else {
      views.push(moments[start].view);
    }
  }

  return views;
}

export class Conversation extends Component<Owned> {
  public override state = { bAway: false };

  private readonly log = createRef<HTMLDivElement>();

  private previousHeight = 0;

  private previousTop = 0;

  private bPrepending = false;

  private lastRead = '';

  public override componentDidUpdate() {

    const element = this.log.current;

    if (element) {
      if (!this.state.bAway) {
        if (!this.bPrepending) {
          element.scrollTop = element.scrollHeight;
        }
      }
    }
  }

  public locate() {

    const { detail } = this.props.host.state;
    const log = this.log.current;

    if (log) {
      if (detail) {
        const target = log.querySelector('.match');

        if (target) {
          this.setState({ bAway: true });
          target.scrollIntoView({ block: 'center' });
        } else {
          this.toEnd();
        }
      }
    }
  }

  public keepPosition(bEarlier: boolean) {

    const element = this.log.current;

    if (element) {
      this.bPrepending = bEarlier;
      this.previousHeight = element.scrollHeight;
      this.previousTop = element.scrollTop;
    }
  }

  public restorePosition() {

    const element = this.log.current;

    if (element) {
      element.scrollTop = this.previousTop + (this.bPrepending ? element.scrollHeight - this.previousHeight : 0);
      this.bPrepending = false;
    }
  }

  public override render() {

    const { host } = this.props;
    const { detail } = host.state;
    let content = <main className="conversation empty">
      <MessagesSquare size={36}/><strong>选择一个会话</strong><span>在左侧按工作区或关键词查找</span>
    </main>;

    if (host.state.pendingId) {
      content = <main className="conversation empty" aria-busy="true">
        <button className="bare back" onClick={host.goBack.bind(host)}><ArrowLeft size={18}/>返回会话列表</button>
        <LoaderCircle className="spin" size={28} aria-hidden="true"/>
        <strong role="status">正在加载会话…</strong>
      </main>;
    } else if (detail) {
      const { session } = detail;
      content = <main className="conversation">
        <header className="chat-head">
          <button className="bare back" aria-label="返回会话列表" onClick={host.goBack.bind(host)}><ArrowLeft size={20}/></button>
          <div className="identity">
            <div className="title-row"><h2 title={session.title}>{session.title}</h2>
              <Runtime value={session.runtime} time={session.confirmed}/>
            </div>
            <div className="path">
              <span>{session.source || '未知'}</span><i/>
              <Folder size={13}/><span title={session.cwd}>{session.cwd || '未知'}</span>
              <i/><GitBranch size={13}/><span>{session.branch || '未知'}</span>
            </div>
          </div>
          <button className={'phase-btn p-' + session.phase} onClick={this.phase.bind(this, session)} aria-label="更改任务阶段">
            <Phase value={session.phase}/><ChevronDown size={14}/>
          </button>
          <button className="bare" aria-label="会话操作" onClick={this.menu.bind(this, session)}><Ellipsis size={21}/></button>
        </header>
        <div className="chat-area">
          <div className="log" ref={this.log} onScroll={this.scrolled.bind(this)} role="log" aria-label="消息记录">
            <div className="log-inner" key={session.id}>
              {detail.bEarlier && <button className="more" onClick={this.page.bind(this, true)}>加载更早的消息</button>}
              {this.timeline(detail)}
              {!detail.messages.length && <p className="hint">这条会话还没有可读取的消息。</p>}
              {detail.bLater && <button className="more" onClick={this.page.bind(this, false)}>加载后续消息</button>}
            </div>
          </div>
          {this.state.bAway && <button className="jump" title="跳至最新消息" aria-label="跳至最新消息"
            onClick={this.latest.bind(this, session)}><ArrowDown size={17}/></button>}
        </div>
        <Composer host={host} detail={detail} key={session.id}/>
      </main>;
    }

    return content;
  }

  private timeline(detail: Detail) {

    const moments: Moment[] = [];
    const { messages, history, session } = detail;
    const query = this.props.host.state.query.q;
    let previous = '';

    for (const entry of messages) {
      const day = new Date(entry.time).toDateString();

      if (previous !== day) {
        previous = day;
        const dayLabel = dateLabel(entry.time);
        moments.push({ time: entry.time, view: <div className="day" key={'day-' + entry.seq}>
          {dayLabel.includes(':') ? '今天' : dayLabel}</div> });
      }

      const term = session.anchor === entry.seq ? query : '';
      moments.push({ entry, time: entry.time, view: this.bubble(entry, term) });
    }

    for (const item of history) {
      if (detail.bEarlier) {
        if (item.changed < messages[0].time) {
          continue;
        }
      }

      if (detail.bLater) {
        if (item.changed > messages[messages.length - 1].time) {
          continue;
        }
      }

      moments.push({ time: item.changed, view: this.marker(item) });
    }

    return timelineViews(moments.sort(byTime), session.anchor);
  }

  private bubble(entry: Entry, term: string) {

    const bUser = entry.role === 'user';
    const bAssistant = entry.role === 'assistant';
    const role = bUser ? 'user' : 'assistant';
    let view = <div className={'tool' + (term ? ' match' : '')} key={entry.seq}>
      <Rich entry={entry} query={term}/>
    </div>;

    if (bUser || bAssistant) {
      view = <article key={entry.seq} className={role + (term ? ' match' : '')}>
        {bAssistant && <span className="bot"><SquareTerminal size={18} strokeWidth={1.85}/></span>}
        <div className="bubble">
          <div className="byline">{bAssistant && <b>Codex</b>}<time title={fullTime(entry.time)}>{clockLabel(entry.time)}</time></div>
          <div className="markdown"><Rich entry={entry} query={term}/></div>
        </div>
      </article>;
    }

    return view;
  }

  private marker(item: History) {

    const from = item.previous ? facetName('phase', item.previous) + ' → ' : '';
    return <div className="marker" title={fullTime(item.changed) + ' · ' + item.actor + ' · ' + item.reason} key={item.requestId}>
      <span>第 {item.iteration} 轮 · {from}{facetName('phase', item.phase)}</span>
    </div>;
  }

  private phase(item: Summary) {

    this.props.host.open('phase', item);
  }

  private menu(item: Summary, event: MouseEvent) {

    this.props.host.menu(item, event);
  }

  private page(bEarlier: boolean) {

    void this.props.host.moreMessages(bEarlier);
  }

  private scrolled() {

    const log = this.log.current;

    if (log) {
      const bAway = log.scrollHeight - log.clientHeight - log.scrollTop > 52;

      if (this.state.bAway !== bAway) {
        this.setState({ bAway });
      }

      if (!bAway) {
        this.markRead();
      }
    }
  }

  private markRead() {

    const { host } = this.props;
    const { detail } = host.state;

    if (detail) {
      if (this.canRead(detail)) {
        const last = detail.messages[detail.messages.length - 1];

        if (last) {
          const id = detail.session.id;
          const flag = id + '/' + last.seq;

          if (this.lastRead !== flag) {
            this.lastRead = flag;
            void host.mutate('hub_edit', { id, cursor: last.seq });
          }
        }
      }
    }
  }

  private canRead(detail: Detail) {

    let bVisible = !document.hidden;

    if (window.innerWidth <= 760) {
      if (!this.props.host.state.bMobileDetail) {
        bVisible = false;
      }
    }

    if (detail.bLater) {
      bVisible = false;
    } else if (!detail.session.unread) {
      bVisible = false;
    }

    return bVisible;
  }

  private latest(item: Summary) {

    void this.props.host.select({ ...item, anchor: -1 });
  }

  private toEnd() {

    if (this.log.current) {
      this.log.current.scrollTop = this.log.current.scrollHeight;
      this.setState({ bAway: false });
      this.markRead();
    }
  }
}
