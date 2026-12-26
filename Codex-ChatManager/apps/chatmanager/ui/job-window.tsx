import { Component, createRef, type MouseEvent, type ReactNode } from 'react';
import { ArrowRight, FileDiff, History, RefreshCw } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import { matchesId, stateOf, type Requirement, type Session } from '../../../packages/chatmanager/records';
import { byCode, type Attempt, type Diff, type Evidence, type Job } from '../../../packages/chatmanager/work';
import { dateText } from './controls';
import { Frame, linkedDecisions, type ModalProps } from './forms';
import { toolName } from './board';

interface ReviewState {
  book: Requirement;

  error: string;

  bSaving: boolean;

  bLoading: boolean;

  displayed?: Evidence;
}

const operationLabels = new Map([
  ['apply', '允许本次写入'], ['deny', '拒绝写入'], ['accept', '验收通过'], ['reject', '驳回'],
  ['transfer', '确认移交'],
  ['hold', '暂停单项'], ['continue', '继续单项'], ['retry', '重新执行'], ['skip', '跳过本项'],
  ['refresh', '重新读取现场'], ['verify', '已确认工具停止，核对现场'],
  ['expand', '确认扩大范围'], ['decline', '保持原范围'],
  ['begin', '暂停并重新讨论'], ['replace', '确认新版计划'], ['abandon', '放弃变更'], ['original', '手动继续原计划'],
]);

function originBook(props: ModalProps) {

  const { book } = props.snapshot.library;

  if (!book) {
    throw new Error('未打开需求。');
  }

  return book;
}

function fileComparison(item: Diff) {

  let label = '修改';

  if (item.to === 'delete') {
    label = '删除';
  } else if (item.from === 'new') {
    label = '新建';
  }

  return <details className="cm-comparison" key={item.path} open>
    <summary><FileDiff/>{label}　{item.path}</summary>
    <div className="cm-sides">
      <div><small>原始内容</small><pre>{item.from === 'unknown' ? '没有可比较的原文' : item.before}</pre></div>
      <div><small>变更后</small><pre>{item.to === 'delete' ? '文件已移除' : item.after}</pre></div>
    </div>
  </details>;
}

function findTurn(book: Requirement, attempt: Attempt) {

  const node = book.sessions.find(matchesId.bind(null, attempt.owner));
  let turn;

  if (node) {
    turn = node.turns.find(matchesId.bind(null, attempt.id));
  }

  return turn;
}

function affectedTask(book: Requirement, job: Job) {

  const { task } = job;
  const origin = book.sessions.find(matchesId.bind(null, job.origin));
  let details;

  if (origin) {
    const next = origin.plan.tasks.find(sameCode.bind(null, task.code));

    if (next) {
      details = <p>新草稿 v{next.version}　{next.text}<small>验收　{next.acceptance}</small>
        <small>范围　{next.files}</small><small>依赖　{next.needs.join('、') || '无'}</small>
        {linkedDecisions(book, next)}</p>;
    }
  }

  return <div key={task.code} className="cm-card">
    <strong>{task.code}　{job.status}</strong>
    <p>原任务 v{task.version}　{task.text}<small>验收　{task.acceptance}</small><small>范围　{job.scope.join('、')}</small></p>
    {details}
  </div>;
}

function sameCode(code: string, item: { code: string }) {

  return code === item.code;
}

function changeChoice(job: Job) {

  return <label key={job.task.code} className="cm-check">
    <input type="checkbox" name="code" value={job.task.code}/>{job.task.code}　{job.task.text}
  </label>;
}

function note(text: string, index: number) {

  return <small key={index}>{text}</small>;
}

function actionsFor(job: Job) {

  const names = [];
  const status = job.status;

  if (status === '等待授权') {
    names.push('apply', 'deny');
  } else if (status === '待验收') {
    names.push('accept', 'reject');
  } else if (status === '待确认范围') {
    names.push('expand', 'decline');
  } else if (status === '待核对') {
    names.push('verify');
  } else if (['失败', '需返工', '已验收', '待复核'].includes(status)) {
    names.push('retry');
  }

  if (job.holds.includes('手动暂停单项')) {
    names.push('continue');
  } else if (['待执行', '执行中', '等待文件', '等待依赖', '等待授权'].includes(status)) {
    names.push('hold');
  }

  if (['待验收', '待复核', '需返工', '等待授权', '失败', '已暂停'].includes(status)) {
    names.push('refresh');
  }

  if (!job.bUnreviewed) {
    if (['待执行', '已暂停', '等待文件', '等待依赖', '失败', '需返工', '待确认范围'].includes(status)) {
      names.push('skip');
    }
  }

  return names;
}

function currentEvidence(job: Job) {

  const attempt = job.attempts.at(-1);
  return attempt ? attempt.evidence : '';
}

function deniedByHold(book: Requirement, job: Job) {

  const node = book.sessions.find(matchesId.bind(null, job.owner));
  let bBlocked = job.holds.length > 0;

  if (node) {
    if (node.holds.length) {
      bBlocked = true;
    }
  }

  return bBlocked;
}

function possibleRecipients(book: Requirement, owner: Session) {

  const choices = [];

  for (const node of book.sessions) {
    if (node.stage !== '执行') {
      continue;
    }

    if (node.id === owner.id) {
      continue;
    }

    if (!node.bEnabled) {
      continue;
    }

    if (stateOf(book, node.id) !== 'live') {
      continue;
    }

    if (owner.profile && node.profile) {
      if (owner.profile.tool === node.profile.tool) {
        choices.push(<option key={node.id} value={node.id}>{node.name} · {toolName(node.profile)}</option>);
      }
    }
  }

  return choices;
}

export class JobWindow extends Component<ModalProps, ReviewState> {
  public override state: ReviewState = { book: originBook(this.props), error: '', bSaving: false, bLoading: false };

  private readonly form = createRef<HTMLFormElement>();

  private request = 0;

  public override componentDidMount() {

    this.loadCurrent();
  }

  public override render() {

    const { close, spec } = this.props;
    const { book, error } = this.state;
    const job = this.job();
    const latest = originBook(this.props);
    const bStale = book.version !== latest.version;
    let title = '调整需求或计划';
    let content;

    if (spec.kind === 'revision') {
      content = this.revision();
    } else if (job) {
      title = job.task.code + ' · ' + job.status;
      content = this.detail(job);
    }

    return <Frame title={title} close={close}>
      <form className="cm-review cm-form" ref={this.form}>
        {bStale && <div className="cm-warning" role="status">
          需求已更新。请刷新后核对最新进度及差异。
          <button type="button" onClick={this.reload.bind(this)}><RefreshCw/>刷新详情</button>
        </div>}
        {content}
        {error && <p className="alert" role="alert">{error}</p>}
      </form>
    </Frame>;
  }

  private job() {

    return this.state.book.jobs.find(byCode.bind(null, this.props.spec.target || ''));
  }

  private loadCurrent() {

    const job = this.job();

    if (job) {
      const id = currentEvidence(job);

      if (id) {
        void this.evidence(id);
      }
    }
  }

  private reload() {

    this.request += 1;
    this.setState({
      book: originBook(this.props), bLoading: false, displayed: undefined, error: '',
    }, this.loadCurrent.bind(this));
  }

  private async evidence(id: string) {

    const { call, snapshot } = this.props;
    this.request += 1;
    const number = this.request;
    this.setState({ bLoading: true, error: '' });

    try {
      const view = await call({ op: 'query', kind: 'evidence', cursor: snapshot.library.focus.cursor, target: id });

      if (!view.lookup || !view.lookup.evidence) {
        throw new Error('未能读取差异。');
      }

      if (number === this.request) {
        this.setState({ displayed: view.lookup.evidence, bLoading: false });
      }
    } catch (error) {
      if (number === this.request) {
        this.setState({ error: errorText(error), bLoading: false });
      }
    }
  }

  private compare(job: Job) {

    const { displayed, bLoading } = this.state;
    const id = currentEvidence(job);
    let result;

    if (bLoading) {
      result = <p role="status">正在读取差异…</p>;
    } else if (displayed) {
      const bLatest = displayed.id === id;
      result = <section>
        <div className="line">
          <strong>{bLatest ? '本轮差异' : '历史差异'}</strong>
          {!bLatest && id && <button type="button" onClick={this.evidence.bind(this, id)}>返回本轮差异</button>}
        </div>
        {displayed.files.map(fileComparison)}
      </section>;
    } else if (id) {
      result = <button type="button" onClick={this.evidence.bind(this, id)}>重新读取差异</button>;
    }

    return result;
  }

  private attempt(entry: Attempt, index: number) {

    const turn = findTurn(this.state.book, entry);
    const versions = [...entry.prior, entry.evidence].filter(Boolean);
    const links = [];

    for (const [number, key] of versions.entries()) {
      links.push(<button key={key} type="button" onClick={this.evidence.bind(this, key)}>差异 {number + 1}</button>);
    }

    return <div key={entry.id} className="cm-card">
      <strong>第 {index + 1} 轮 · {dateText(entry.time)}　任务版本 {entry.version}</strong>
      {turn && <><small>{toolName(turn.profile)} · {turn.status} · {turn.id.slice(0, 8)}</small>
        {turn.summary && <p>{turn.summary}</p>}</>}
      <small>{entry.approval || '没有写入批准'}　{entry.check}</small>
      {entry.reviews.map(note)}
      <div className="line">{links}</div>
    </div>;
  }

  private detail(job: Job) {

    const { book } = this.state;
    const { task } = job;
    const owner = book.sessions.find(matchesId.bind(null, job.owner));
    const last = job.attempts.at(-1);
    const holds = new Set(job.holds);

    if (owner) {
      for (const reason of owner.holds) {
        holds.add(reason);
      }
    }

    const names = actionsFor(job);

    return <>
      <h3>{task.text}</h3>
      <small>已确认计划 v{job.basis} · {job.author} · {dateText(job.granted)}</small>
      {owner && <button type="button" className="bare" onClick={this.props.navigate.bind(null, book.id, job.owner, '')}>
        负责会话　{owner.name}<ArrowRight/></button>}
      <div className="cm-card"><b>验收条件</b>{task.acceptance}
        <b>文件范围{job.bExclusive && ' · 项目独占'}</b>{job.scope.join('、')}
        <small>依赖　{task.needs.join('、') || '无'}</small></div>
      {!!holds.size && <div className="cm-warning">暂停原因　{[...holds].join('、')}。请核对后手动继续。</div>}
      {job.reason && <p>{job.reason}</p>}
      {job.status === '等待授权' && <p>以下内容尚未写入。允许后会直接更新当前工程，验收前仍保护相关文件。</p>}
      {job.status === '待验收' && <p>工程已更新。请检查实际运行结果，通过后将放行符合条件的下一项。</p>}
      {job.status === '待确认范围' && <label>申请额外文件<textarea name="files" defaultValue={job.requested.join('\n')}/></label>}
      {last && <small>检查记录　{last.check}</small>}
      {this.compare(job)}
      {!!job.attempts.length && <details>
        <summary><History/> 运行与验收记录 · {job.attempts.length}</summary>
        {job.attempts.map(this.attempt.bind(this))}
      </details>}
      {['待验收', '需返工', '失败', '已验收', '待复核'].includes(job.status) &&
        <label>验收或重做意见<textarea rows={2} name="text" maxLength={4000} defaultValue={job.instruction}/></label>}
      {owner && this.reassign(job, owner)}
      <div className="buttons">{names.map(this.button.bind(this))}</div>
    </>;
  }

  private reassign(job: Job, owner: Session) {

    const choices = possibleRecipients(this.state.book, owner);
    let control;

    if (job.transfer) {
      control = <small>正在等待原工具停止，核对后才能完成交接。</small>;
    } else if (!['已跳过', '已验收', '待验收', '待核对', '写入中', '待复核'].includes(job.status)) {
      if (choices.length) {
        control = <details><summary>移交给其他执行会话</summary>
          <label>接收会话<select name="recipient" defaultValue="">
            <option disabled value="">请选择同一工具的会话</option>{choices}
          </select></label>
          <small>移交会暂停本项并保留进度。接收方需要手动继续。换工具请从会话的模型按钮创建子会话。</small>
          {this.button('transfer')}
        </details>;
      }
    }

    return control;
  }

  private revision() {

    const { book } = this.state;
    const { revision } = book;
    const items: ReactNode[] = [];
    let controls;

    if (revision) {
      if (['变更中', '已放弃'].includes(revision.state)) {
        for (const code of revision.scope) {
          const job = book.jobs.find(byCode.bind(null, code));

          if (job) {
            items.push(affectedTask(book, job));
          }
        }

        if (revision.state === '已放弃') {
          controls = <><p>已保留原计划。手动继续时只解除本次变更造成的暂停。</p>{this.button('original')}</>;
        } else {
          controls = <>
            <p>{revision.reason}。可关闭窗口，回到原计划编辑任务。确认新版后仍需手动继续。</p>
            <div className="buttons">{this.button('abandon')}{this.button('replace')}</div>
          </>;
        }
      }
    }

    if (!controls) {
      controls = <>
        <label>变更原因<textarea rows={3} name="text" maxLength={4000}/></label>
        <fieldset><legend>选择受影响的任务</legend>
          <small>自动包含依赖这些任务的后续项。不勾选时，将暂停整个需求。</small>
          {book.jobs.map(changeChoice)}
        </fieldset>
        {this.button('begin')}
      </>;
    }

    return <>{items}{controls}</>;
  }

  private blocked(operation: string) {

    const { book, bSaving, displayed, bLoading } = this.state;
    const job = this.job();
    let bBlocked = bSaving;

    if (originBook(this.props).version !== book.version) {
      bBlocked = true;
    }

    if (job) {
      if (['apply', 'accept', 'retry', 'expand'].includes(operation)) {
        if (deniedByHold(book, job)) {
          bBlocked = true;
        }
      }

      if (displayed) {
        if (displayed.id !== currentEvidence(job)) {
          bBlocked = true;
        }
      } else if (operation === 'apply' || operation === 'accept') {
        bBlocked = true;
      }
    }

    if (bLoading) {
      bBlocked = true;
    }

    return bBlocked;
  }

  private button(operation: string) {

    const bMain = ['apply', 'accept', 'retry', 'original', 'begin', 'replace', 'expand', 'verify', 'continue'].includes(operation);
    return <button type="button" key={operation} className={bMain ? 'primary' : ''} disabled={this.blocked(operation)}
      onClick={this.commit.bind(this, operation)}>{operationLabels.get(operation)}</button>;
  }

  private command(operation: string, data: FormData) {

    const { book } = this.state;
    const job = this.job();
    const input: Record<string, unknown> = {
      op: 'change', requirement: book.id, version: book.version, id: crypto.randomUUID(), operation,
      text: String(data.get('text') ?? ''),
    };

    if (job) {
      const last = job.attempts.at(-1);
      input.action = 'control';
      input.session = job.owner;
      input.target = job.task.code;
      input.files = String(data.get('files') ?? '');

      if (operation === 'transfer') {
        const recipient = data.get('recipient');

        if (!recipient) {
          throw new Error('请选择接收任务的执行会话。');
        }

        input.recipient = String(recipient);
      }

      if (last) {
        input.attempt = last.id;
        input.token = last.evidence;
      }
    } else {
      input.action = 'revision';
      input.codes = data.getAll('code').map(String);
      input.target = book.revision ? book.revision.id : '';
    }

    return input;
  }

  private async commit(operation: string, event: MouseEvent<HTMLButtonElement>) {

    if (event.isTrusted) {
      const form = this.form.current;

      if (form) {
        if (!this.blocked(operation)) {
          this.setState({ bSaving: true, error: '' });

          try {
            await this.props.call(this.command(operation, new FormData(form)));
            this.props.close();
          } catch (error) {
            this.setState({ bSaving: false, error: errorText(error) });
          }
        }
      }
    }
  }
}
