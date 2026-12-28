import { Component, createRef, type ChangeEvent, type MouseEvent } from 'react';
import { Check, GitBranch, RefreshCw } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import { matchesId, stages, stateOf, type Requirement, type Session, type Task } from '../../../packages/chatmanager/records';
import {
  byCode, ownedBy, profileSchema, providers, requireChoice, sameModel, unavailable, type Agents,
  type Capability, type Job, type ModelChoice, type Profile,
} from '../../../packages/chatmanager/work';
import { Frame, linkedDecisions, type ModalProps } from './forms';

const themes = new Map([
  ['host', '跟随宿主'], ['dark', '经典深色'], ['light', '纸白浅色'],
  ['ocean', '深海蓝'], ['forest', '松林绿'], ['contrast', '高对比度'],
]);

interface Selection {
  tool: string;

  model: string;

  mode: string;

  effort: string;
}

interface ChoiceState {
  selection: Selection;

  stage: string;

  error: string;

  bSaving: boolean;
}

function fromProfile(profile?: Profile): Selection {

  let value: Selection = { tool: '', model: '', mode: '', effort: '' };

  if (profile) {
    value = { ...profile };
  }

  return value;
}

function findCapability(agents: Agents, tool: string) {

  let value = unavailable(tool);

  for (const item of agents.available) {
    if (item.tool === tool) {
      value = item;
      break;
    }
  }

  return value;
}

function withDefault(selection: Selection, item: Capability) {

  const next = { ...selection };

  if (!next.model) {
    next.model = item.preferred;
    const choice = item.models.find(sameModel.bind(null, next.model));

    if (choice) {
      next.effort = choice.preferred;
    }

    next.mode = item.modes[0] || '';
  }

  return next;
}

function settingLabel(name: string) {

  let title = name;

  if (name === 'default') {
    title = '默认模式';
  } else if (name === 'plan') {
    title = '规划模式';
  }

  return <option key={name} value={name}>{title}</option>;
}

function modelOption(item: ModelChoice) {

  return <option key={item.id} value={item.id}>{item.name}</option>;
}

function configurationError(profile: Selection, current: Capability) {

  let reason = '';

  if (current.status === '就绪') {
    try {
      requireChoice(current, profileSchema.parse(profile));
    } catch (error) {
      reason = errorText(error);
    }
  } else if (profile.tool) {
    reason = current.error || current.status;
  }

  return reason;
}

function modelControls(
  choice: Selection, current: Capability, bStandalone: boolean, change: (event: ChangeEvent<HTMLSelectElement>) => void,
) {

  const item = current.models.find(sameModel.bind(null, choice.model));
  const bCodex = current.tool === 'Codex';
  let levels: string[] = [];

  if (item) {
    levels = item.efforts;
  }

  return <>
    <label>模型<select aria-label="模型" name="model" value={choice.model} onChange={change}>
      {!item && <option value={choice.model}>{choice.model}（已不可用）</option>}
      {current.models.map(modelOption)}</select></label>
    <div className="cm-choices">
      <label>{bCodex ? '推理强度' : '思考等级'}<select name="effort" value={choice.effort} disabled={!levels.length} onChange={change}>
        {!levels.length && <option value="">工具默认</option>}
        {!!levels.length && !levels.includes(choice.effort) && <option value={choice.effort}>请重新选择</option>}
        {levels.map(settingLabel)}</select></label>
      <label>工作模式<select name="mode" value={choice.mode} onChange={change}>
        {!current.modes.includes(choice.mode) && <option value={choice.mode}>请重新选择</option>}
        {current.modes.map(settingLabel)}</select></label>
    </div>
    <small>{bCodex ? 'Codex 使用只读临时对话。' : 'Antigravity 使用独立的受限会话。'}
      {bStandalone && '独立项目只提供当前分支的会话材料，不访问项目文件。'}
      {!bStandalone && '后台按需提供当前项目的代码片段和 Git 查询结果，会话材料只沿当前分支读取。提交和推送需分别确认。'}</small>
  </>;
}

function selectionRow(book: Requirement, task: Task, origin: string, bLocked: boolean, bDefault: boolean) {

  return <label className="cm-check cm-choice" key={task.code}>
    <input type="checkbox" name="code" value={task.code} disabled={bLocked} defaultChecked={bDefault}/>
    <span><strong>{task.code}　{task.text}</strong>
      <small>{origin}</small>
      <small>验收　{task.acceptance || '未填写'}</small><small>范围　{task.files || '未填写'}</small>
      {!!task.needs.length && <small>依赖　{task.needs.join('、')}</small>}
      {linkedDecisions(book, task)}
    </span>
  </label>;
}

function handoffRow(book: Requirement, job: Job) {

  let bLocked = ['已验收', '已跳过', '待验收', '写入中', '待复核'].includes(job.status);

  if (job.transfer) {
    bLocked = true;
  }

  const hint = bLocked ? ' · 当前不能移交' : '';
  return selectionRow(book, job.task, job.status + hint, bLocked, false);
}

function handoff(book: Requirement, node: Session) {

  const jobs = book.jobs.filter(ownedBy.bind(null, node.id));
  return <fieldset><legend>切换工具会创建{node.stage}子会话</legend>
    <small>保留原对话。新工具可以读取本分支允许的材料，不复制原工具的对话。保存后不会立即发送。</small>
    <label>交接说明<textarea name="quote" maxLength={4000} rows={3} placeholder="可选。填写本次目标或希望保留的结论。"/></label>
    {!!jobs.length && <>
      <strong>选择需要移交的任务</strong>
      <small>只暂停选中项。原工具停止后才能交接，新分支需手动继续。</small>
      {jobs.map(handoffRow.bind(null, book))}
    </>}
  </fieldset>;
}

function confirmedChoices(book: Requirement) {

  const rows = [];
  const seen = new Set<string>();

  for (const plan of book.sessions) {
    if (stateOf(book, plan.id) !== 'live') {
      continue;
    }

    if (!plan.bEnabled) {
      continue;
    }

    for (const version of [...plan.confirmed].reverse()) {
      for (const task of version.tasks) {
        if (seen.has(task.code)) {
          continue;
        }

        if (book.jobs.some(byCode.bind(null, task.code))) {
          continue;
        }

        rows.push(selectionRow(book, task, plan.name + ' · 已确认 v' + version.version, false, false));
        seen.add(task.code);
      }
    }
  }

  return rows;
}

function executionChoices(book: Requirement, node: Session, kind: string) {

  const rows = [];

  if (kind === 'execute') {
    for (const task of node.plan.tasks) {
      const bLocked = book.jobs.some(byCode.bind(null, task.code));
      const title = bLocked ? '已有执行会话' : '计划草稿 v' + task.version;
      rows.push(selectionRow(book, task, title, bLocked, !bLocked));
    }

    for (const note of node.plan.conclusions) {
      rows.push(<blockquote key={note.id}>一并确认的讨论结论　{note.text}</blockquote>);
    }
  } else {
    rows.push(...confirmedChoices(book));
  }

  return <fieldset><legend>选择本次授权的任务</legend>
    {rows.length === 0 && <small>没有可分配的已确认任务。请回到计划核对任务。</small>}
    {rows}
    <label className="cm-check"><input type="checkbox" name="exclusive"/>独占项目执行</label>
    <small>将任务、验收条件和范围内文件交给所选工具。每轮一项，先核对差异再写入工程。验收通过后继续下一项。</small>
  </fieldset>;
}

function titleOf(kind: string) {

  const labels = new Map([
    ['preferences', '工具与主题'], ['profile', '会话模型'], ['execute', '确认计划并执行'], ['launch', '选择已确认任务'],
  ]);
  return labels.get(kind) || '选择工具';
}

function labelFor(kind: string, bFork: boolean) {

  let label = bFork ? '创建子会话' : '保存模型';

  if (kind === 'preferences') {
    label = '保存阶段默认值';
  } else if (!bFork) {
    if (kind === 'execute') {
      label = '确认并执行';
    } else if (kind === 'launch') {
      label = '开始执行';
    }
  }

  return label;
}

function isFork(node: Session, tool: string) {

  let bSwitching = false;

  if (node.profile) {
    if (tool) {
      bSwitching = node.profile.tool !== tool;
    }
  }

  return bSwitching;
}

export class ModelWindow extends Component<ModalProps, ChoiceState> {
  private readonly form = createRef<HTMLFormElement>();

  private readonly original = this.props.snapshot;

  private readonly node = this.source();

  public override state: ChoiceState = this.initial();

  public override componentDidMount() {

    const { tool } = this.state.selection;

    if (tool) {
      this.detect(tool);
    }
  }

  public override render() {

    const { close, spec, snapshot } = this.props;
    const { selection, bSaving, error } = this.state;
    const current = findCapability(snapshot.agents, selection.tool);
    const choice = withDefault(selection, current);
    const reason = configurationError(choice, current);
    const bFork = this.switching();
    const bPreferences = spec.kind === 'preferences';
    let bDisabled = bSaving;

    if (reason) {
      bDisabled = true;
    }

    if (!choice.tool) {
      if (!bPreferences) {
        bDisabled = true;
      }
    }

    return <Frame title={titleOf(spec.kind)} close={close}>
      <form ref={this.form} className="cm-form cm-model-window">
        {bPreferences && this.preferences()}
        {this.tasks(bFork)}
        <div className="line">
          <strong>调用工具</strong><span className="spacer"/>
          {selection.tool && <button type="button" title="重新检测" className="bare"
            disabled={current.status === '检测中'} onClick={this.probe.bind(this, selection.tool)}><RefreshCw/>重新检测</button>}
        </div>
        <div className="cm-tools">
          {bPreferences && this.toolButton('')}
          {providers.map(this.toolButton.bind(this))}
        </div>
        {!selection.tool && <small>未选工具时只在本机记录消息，不会向模型发送。</small>}
        {current.status === '就绪' && modelControls(choice, current, snapshot.project.bStandalone, this.select.bind(this))}
        {reason && <p role="status" className="cm-warning">{reason}</p>}
        {error && <p role="alert" className="alert">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={close}>取消</button>
          <button type="button" className="primary" disabled={bDisabled} onClick={this.commit.bind(this, choice)}>
            {bFork ? <GitBranch/> : <Check/>}{labelFor(spec.kind, bFork)}</button>
        </div>
      </form>
    </Frame>;
  }

  private source() {

    const { book } = this.original.library;
    const { node } = this.props.spec;
    let source;

    if (book && node) {
      source = book.sessions.find(matchesId.bind(null, node.id));
    }

    return source;
  }

  private initial() {

    const { kind } = this.props.spec;
    let stage = '讨论';
    let profile;

    if (this.node) {
      stage = this.node.stage;
      profile = this.node.profile;
    }

    if (kind === 'execute') {
      stage = '执行';
      profile = this.original.agents.profiles[stage];

      if (!profile) {
        if (this.node) {
          profile = this.node.profile;
        }
      }
    } else if (kind === 'preferences') {
      profile = this.original.agents.profiles[stage];
    }

    return { stage, selection: fromProfile(profile), bSaving: false, error: '' };
  }

  private switching() {

    let bFork = false;

    if (this.node) {
      if (this.props.spec.kind !== 'execute') {
        bFork = isFork(this.node, this.state.selection.tool);
      }
    }

    return bFork;
  }

  private tasks(bFork: boolean) {

    const { book } = this.original.library;
    const { kind } = this.props.spec;
    let fields;

    if (book && this.node) {
      if (bFork) {
        fields = handoff(book, this.node);
      } else if (kind === 'execute' || kind === 'launch') {
        fields = executionChoices(book, this.node, kind);
      }
    }

    return fields;
  }

  private preferences() {

    const entries = [];

    for (const [value, title] of themes) {
      entries.push(<option key={value} value={value}>{title}</option>);
    }

    return <>
      <label>界面主题<select value={this.props.snapshot.agents.theme} onChange={this.theme.bind(this)}>{entries}</select></label>
      <small>主题选择立即保存。阶段默认值应用于本机新建的会话，已有会话保留自己的设置。</small>
      <label>默认配置阶段<select value={this.state.stage} onChange={this.stage.bind(this)}>{stages.map(settingLabel)}</select></label>
    </>;
  }

  private toolButton(tool: string) {

    return <button type="button" key={tool} aria-pressed={this.state.selection.tool === tool}
      onClick={this.choose.bind(this, tool)}>{tool || '仅本机'}</button>;
  }

  private async theme(event: ChangeEvent<HTMLSelectElement>) {

    try {
      await this.props.call({ op: 'theme', value: event.currentTarget.value });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private stage(event: ChangeEvent<HTMLSelectElement>) {

    const stage = event.currentTarget.value;
    const selection = fromProfile(this.original.agents.profiles[stage]);
    this.setState({ stage, selection, error: '' });
    this.detect(selection.tool);
  }

  private choose(tool: string) {

    if (tool !== this.state.selection.tool) {
      const selection = { tool, model: '', effort: '', mode: '' };
      this.setState({ selection, error: '' });
      this.detect(tool);
    }
  }

  private detect(tool: string) {

    if (tool) {
      const info = findCapability(this.props.snapshot.agents, tool);

      if (info.status === '未检测') {
        void this.probe(tool);
      }
    }
  }

  private async probe(tool: string) {

    try {
      await this.props.call({ op: 'probe', tool });
    } catch (error) {
      this.setState({ error: errorText(error) });
    }
  }

  private select(event: ChangeEvent<HTMLSelectElement>) {

    const { value, name } = event.currentTarget;
    const info = findCapability(this.props.snapshot.agents, this.state.selection.tool);
    const selection = withDefault(this.state.selection, info);

    if (name === 'model') {
      selection.model = value;
      const item = info.models.find(sameModel.bind(null, value));

      if (item) {
        selection.effort = item.preferred;
      }
    } else if (name === 'mode') {
      selection.mode = value;
    } else {
      selection.effort = value;
    }

    this.setState({ selection, error: '' });
  }

  private request(choice: Selection, data: FormData) {

    const { spec } = this.props;
    const { agents, library } = this.original;
    const id = crypto.randomUUID();
    const profile = choice.tool ? choice : undefined;
    let input: Record<string, unknown>;

    if (spec.kind === 'preferences') {
      input = { id, op: 'defaults', version: agents.revision, profile, stage: this.state.stage };
    } else {
      const { book } = library;

      if (!book || !this.node) {
        throw new Error('当前会话已关闭。');
      }

      const codes = data.getAll('code').map(String);
      input = { id, op: 'change', requirement: book.id, version: book.version, session: this.node.id, profile };

      if (this.switching()) {
        input.action = 'fork';
        input.codes = codes;
        input.quote = String(data.get('quote') ?? '');
        input.name = this.node.name.slice(0, 55) + ' · ' + choice.tool;
      } else if (spec.kind === 'execute' || spec.kind === 'launch') {
        input.action = spec.kind === 'execute' ? 'confirm' : 'launch';
        input.codes = codes;
        input.bExclusive = data.has('exclusive');
      } else {
        input.action = 'configure';
      }
    }

    return input;
  }

  private async commit(choice: Selection, event: MouseEvent<HTMLButtonElement>) {

    if (event.isTrusted) {
      const form = this.form.current;

      if (form) {
        if (!this.state.bSaving) {
          this.setState({ bSaving: true, error: '' });

          try {
            await this.props.call(this.request(choice, new FormData(form)));
            this.props.close();
          } catch (error) {
            this.setState({ bSaving: false, error: errorText(error) });
          }
        }
      }
    }
  }
}
