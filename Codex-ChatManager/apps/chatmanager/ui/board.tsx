import { Component, type ReactNode } from 'react';
import { ChevronRight, GitBranch, ListChecks, Pause, Play } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import { matchesId, stateOf, type Requirement, type Session } from '../../../packages/chatmanager/records';
import { byCode, ownedBy, type Job, type Profile } from '../../../packages/chatmanager/work';
import { type Controls } from './controls';
import type { ChatProps } from './composer';

interface BoardProps extends Controls {
  book: Requirement;
}

interface BoardState {
  bByPlan: boolean;
}

interface QueueState {
  bSaving: boolean;

  error: string;
}

export function toolName(profile?: Profile) {

  let title = '选择模型';

  if (profile) {
    const names = [profile.tool, profile.model, profile.effort];

    if (profile.mode === 'plan') {
      names.push('规划');
    }

    title = names.filter(Boolean).join(' · ');
  }

  return title;
}

function reviewButton(props: BoardProps, job: Job) {

  const { book, open } = props;
  const code = job.task.code;
  const item = book.sessions.find(matchesId.bind(null, job.owner));
  const origin = book.sessions.find(matchesId.bind(null, job.origin));
  const session = item ? item.name : '';
  const plan = origin ? origin.name : '';
  const title = plan + ' v' + job.basis + ' → ' + session;
  const hold = [...new Set(job.holds)].join('、');

  return <button className="cm-job" key={code} title={title} onClick={open.bind(null, 'review', { book, target: code })}>
    <div><b>{code}</b><em data-job={job.status}>{job.status}</em><ChevronRight/></div>
    <span>{job.task.text}</span><small>{title}</small>
    {hold && <small className="cm-attention">{hold}</small>}
    {job.transfer && <small>正在交接，等待原工具停止</small>}
  </button>;
}

function queueSummary(list: Job[]) {

  let passed = 0;

  for (const job of list) {
    if (job.status === '已验收') {
      passed += 1;
    }
  }

  return <div className="cm-progress">
    <progress value={passed} max={list.length || 1}/><small>已验收 {passed} / {list.length}</small>
  </div>;
}

function includeJob(bByPlan: boolean, id: string, job: Job) {

  const key = bByPlan ? job.origin : job.owner;
  return key === id;
}

export class Board extends Component<BoardProps, BoardState> {
  public override state: BoardState = { bByPlan: true };

  public override render() {

    const { book, open } = this.props;
    const { bByPlan } = this.state;
    const sections = [];
    const { revision } = book;
    let pending;

    if (revision) {
      if (['已放弃', '变更中'].includes(revision.state)) {
        pending = <div className="cm-warning">
          {revision.state} · {revision.reason}　{revision.scope.join('、')}
          <button onClick={open.bind(null, 'revision', { book })}>处理变更</button>
        </div>;
      }
    }

    for (const session of book.sessions) {
      if (stateOf(book, session.id) === 'live') {
        const tasks = this.jobsFor(session);

        if (tasks.length) {
          sections.push(<section className="cm-job-group" key={session.id}>
            <button className="bare" onClick={this.props.navigate.bind(null, book.id, session.id, '')}>
              <GitBranch/>{session.name}<ChevronRight/></button>
            <div className="cm-job-grid">{tasks}</div>
          </section>);
        }
      }
    }

    return <section className="cm-board">
      <div className="line">
        <div className="cm-tools">
          <button aria-pressed={bByPlan} onClick={this.view.bind(this, true)}>计划视图</button>
          <button aria-pressed={!bByPlan} onClick={this.view.bind(this, false)}>会话视图</button>
        </div><span className="spacer"/>
        {!!book.jobs.length && !pending && <button onClick={open.bind(null, 'revision', { book })}>调整需求或计划</button>}
      </div>
      {pending}
      {queueSummary(book.jobs)}
      {sections}
      {!sections.length && <small>计划会话生成任务后，可以在这里按计划或负责的执行会话查看。</small>}
    </section>;
  }

  private view(bByPlan: boolean) {

    this.setState({ bByPlan });
  }

  private jobsFor(session: Session) {

    const { book, navigate } = this.props;
    const { bByPlan } = this.state;
    const list = book.jobs.filter(includeJob.bind(null, bByPlan, session.id));
    const rows: ReactNode[] = [];

    for (const job of list) {
      rows.push(reviewButton(this.props, job));
    }

    for (const task of session.plan.tasks) {
      if (!book.jobs.some(byCode.bind(null, task.code))) {
        rows.push(<button key={task.code} className="cm-job" onClick={navigate.bind(null, book.id, session.id, '')}>
          <div><b>{task.code}</b><em>未分配</em><ChevronRight/></div>
          <span>{task.text}</span><small>返回计划查看或编辑</small>
        </button>);
      }
    }

    return rows;
  }
}

export class QueuePanel extends Component<ChatProps, QueueState> {
  public override state: QueueState = { bSaving: false, error: '' };

  public override render() {

    const { book, node, open, bReadOnly } = this.props;
    const list = book.jobs.filter(ownedBy.bind(null, node.id));
    const rows = [];
    const bPaused = node.holds.length > 0;
    let bDisabled = bReadOnly;

    if (this.state.bSaving) {
      bDisabled = true;
    }

    for (const job of list) {
      rows.push(reviewButton(this.props, job));
    }

    for (const job of book.jobs) {
      if (job.transfer === node.id) {
        rows.push(reviewButton(this.props, job));
      }
    }

    let action = <button disabled={bDisabled} onClick={this.control.bind(this, 'pause')}><Pause/>暂停队列</button>;

    if (bPaused) {
      action = <button disabled={bDisabled} onClick={this.control.bind(this, 'resume')}><Play/>继续执行</button>;
    }

    return <section className="cm-queue">
      {queueSummary(list)}
      {bPaused && <small className="cm-attention">{node.holds.join(' · ')}</small>}
      <div className="line">
        <button className="primary" disabled={bDisabled} onClick={open.bind(null, 'launch', { book, node })}>
          <ListChecks/>选择任务</button>
        {list.length > 0 && action}
      </div>
      {this.state.error && <p className="alert" role="alert">{this.state.error}</p>}
      {rows}
      {!rows.length && <small>选择已确认的任务，或选择模型后发送“执行 T01”。仅记录消息不会启动任务。</small>}
      {!!book.jobs.length && <button className="bare" disabled={bDisabled}
        onClick={open.bind(null, 'revision', { book })}>调整需求或计划</button>}
    </section>;
  }

  private async control(operation: string) {

    const { book, node, call } = this.props;
    this.setState({ bSaving: true, error: '' });

    try {
      await call({
        op: 'change', action: 'control', id: crypto.randomUUID(), requirement: book.id, session: node.id,
        version: book.version, operation,
      });
      this.setState({ bSaving: false });
    } catch (error) {
      this.setState({ bSaving: false, error: errorText(error) });
    }
  }
}
