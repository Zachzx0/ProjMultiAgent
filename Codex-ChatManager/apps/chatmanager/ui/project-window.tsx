import { Component, createRef, type ChangeEvent, type SyntheticEvent } from 'react';
import { ArrowUp, CornerUpLeft, FileCode2, Folder, GitCommitHorizontal, RefreshCw, Upload } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import {
  actionName, maxSourceLine, type ProjectResult, type ProjectRun, type RecipeInfo, type SourceMatch,
} from '../../../packages/chatmanager/project';
import { matchesId } from '../../../packages/chatmanager/records';
import { dateText, trimmedSelection } from './controls';
import { Frame, type ModalProps } from './forms';
import { ProjectChannel } from './project-channel';

interface State {
  tab: string;

  kind: string;

  path: string;

  keyword: string;

  line: string;

  pages: number[];

  search?: {
    path: string;

    text: string;
  };

  result: ProjectResult;

  preview?: ProjectResult;

  error: string;

  bBusy: boolean;
}

const choices = [
  ['status', '文件状态'], ['diff', '未暂存'], ['staged', '已暂存'], ['log', '提交记录'],
  ['branches', '分支'], ['remotes', '远端'],
];

function initialKind(tab: string) {

  const defaults: Record<string, string> = { git: 'status', code: 'list', checks: 'recipes' };
  return defaults[tab] ?? '';
}

function parentOf(path: string) {

  return path.replace(/\/$/u, '').split('/').slice(0, -1).join('/');
}

function latestRuns(props: ModalProps) {

  const { book, focus } = props.snapshot.library;
  let runs: ProjectRun[] = [];

  if (book) {
    const node = book.sessions.find(matchesId.bind(null, focus.session));

    if (node) {
      runs = node.runs ?? [];
    }
  }

  return [...runs].reverse();
}

function remoteOption(name: string) {

  return <option key={name} value={name}>{name}</option>;
}

function fileOption(name: string) {

  return <label className="cm-check" key={name}>
    <input type="checkbox" name="files" value={name}/><span>{name}</span>
  </label>;
}

export class ProjectWindow extends Component<ModalProps, State> {
  public override state: State = {
    tab: this.props.spec.target ?? 'code', kind: '', path: '', keyword: '', line: '1',
    bBusy: false, result: { text: '' }, error: '', pages: [],
  };

  private readonly channel = new ProjectChannel(this.props);

  private readonly output = createRef<HTMLPreElement>();

  private readonly selection = createRef<HTMLFormElement>();

  private bBusy = false;

  public override componentDidMount() {

    this.show(this.state.tab);
  }

  public override componentWillUnmount() {

    this.channel.close();
  }

  public override render() {

    const { snapshot, spec, close } = this.props;
    const { preview, bBusy, error } = this.state;
    const bExecution = this.execution();

    return <Frame title="项目代码与 Git" close={close}>
      <div className="cm-project cm-form">
        <small className="cm-project-root">{spec.node && spec.node.stage} · {snapshot.project.path}</small>
        <div className="cm-project-body" hidden={Boolean(preview)}>
          <div className="line cm-project-tabs">
            {this.tab('code', '代码')}
            {this.tab('git', 'Git')}
            {bExecution && this.tab('checks', '编译与测试')}
            {bExecution && this.tab('runs', '运行记录')}
          </div>
          {this.page()}
        </div>
        {preview && this.confirmation(preview)}
        {bBusy && <small role="status">正在核对，请稍候…</small>}
        {error && <p role="alert" className="cm-warning">{error}</p>}
      </div>
    </Frame>;
  }

  private execution() {

    const { node } = this.props.spec;
    return Boolean(node && node.stage === '执行');
  }

  private tab(tab: string, label: string) {

    return <button aria-pressed={this.state.tab === tab} disabled={this.state.bBusy}
      onClick={this.show.bind(this, tab)}>{label}</button>;
  }

  private show(tab: string) {

    const kind = initialKind(tab);
    this.setState({ tab, kind, error: '', path: '', line: '1', keyword: '', result: { text: '' }, pages: [], search: undefined });

    if (kind) {
      void this.submit({ phase: 'inspect', query: { kind } });
    }
  }

  private async submit(command: Record<string, unknown>) {

    if (!this.bBusy) {
      this.bBusy = true;
      this.setState({ bBusy: true, error: '' });

      try {
        const result = await this.channel.request(command);

        if (command.phase === 'prepare') {
          this.setState({ preview: result });
        } else if (command.phase === 'inspect') {
          this.setState({ result });
        } else {
          this.setState({ tab: 'runs', result, preview: undefined });
        }
      } catch (error) {
        this.setState({ error: errorText(error), preview: undefined });
      } finally {
        this.bBusy = false;
        this.setState({ bBusy: false });
      }
    }
  }

  private page() {

    let page;

    if (this.state.tab === 'runs') {
      page = this.history();
    } else {
      page = this.content();
    }

    return page;
  }

  private content() {

    const { tab, kind, path, result, bBusy } = this.state;

    const hint = tab === 'checks' ? '项目子目录（留空为根目录）' : '相对路径（留空为项目根目录）';
    const bCode = tab === 'code';
    let panel;
    let publication;
    let up;

    if (bCode) {
      panel = this.sourceTools();
      up = <button title="返回上级目录" disabled={bBusy ? true : !path}
        onClick={this.browse.bind(this, parentOf(path) + '/')}><ArrowUp/></button>;
    } else if (tab === 'git') {
      panel = <div className="line cm-project-tools">{choices.map(this.gitButton.bind(this))}</div>;

      if (this.execution()) {
        publication = this.publishTools(kind, result.choices ?? []);
      }
    } else {
      panel = <button disabled={bBusy} onClick={this.query.bind(this, 'recipes')}><RefreshCw/>检测项目命令</button>;
    }

    return <>
      <div className="line cm-project-path">
        {up}
        <input aria-label="项目相对路径" value={path} placeholder={hint} disabled={bBusy}
          onChange={this.updatePath.bind(this)}/>
      </div>
      {panel}
      {this.resultText()}
      {tab === 'checks' && (result.recipes ?? []).map(this.recipe.bind(this))}
      {publication}
    </>;
  }

  private updatePath(event: ChangeEvent<HTMLInputElement>) {

    this.setState({ path: event.target.value, line: '1', result: { text: '' }, error: '', pages: [], search: undefined });
  }

  private updateLine(event: ChangeEvent<HTMLInputElement>) {

    this.setState({ line: event.target.value });
  }

  private updateKeyword(event: ChangeEvent<HTMLInputElement>) {

    this.setState({ keyword: event.target.value });
  }

  private sourceTools() {

    const { keyword, line, bBusy } = this.state;
    return <>
      <div className="line cm-project-tools">
        <button disabled={bBusy} onClick={this.query.bind(this, 'list')}>列目录</button>
        <button disabled={bBusy} onClick={this.query.bind(this, 'read')}>读取文件</button>
        <label className="line">起始行<input aria-label="起始行" type="number" value={line}
          min="1" max={maxSourceLine} disabled={bBusy} onChange={this.updateLine.bind(this)}/></label>
      </div>
      <div className="line cm-project-path">
        <input aria-label="关键词" placeholder="文件名或代码片段" value={keyword} maxLength={180} disabled={bBusy}
          onChange={this.updateKeyword.bind(this)}/>
        <button disabled={bBusy} onClick={this.query.bind(this, 'find')}>找文件</button>
        <button disabled={bBusy} onClick={this.query.bind(this, 'search')}>搜代码</button>
      </div>
      {this.navigation()}
    </>;
  }

  private navigation() {

    const { pages, result, search, kind, bBusy, path } = this.state;
    let back;
    let next;
    let previous;

    if (kind === 'read') {
      if (search) {
        back = <button disabled={bBusy} onClick={this.returnToSearch.bind(this)}>返回搜索结果</button>;
      }

      if (pages.length > 1) {
        previous = <button disabled={bBusy} onClick={this.readPage.bind(this, pages.slice(0, -1), path)}>上一段</button>;
      }

      if (result.nextLine) {
        next = <button disabled={bBusy} onClick={this.readPage.bind(this, [...pages, result.nextLine], path)}>
          下一段 · 第 {result.nextLine} 行</button>;
      }
    }

    return (back || previous || next) && <div className="line cm-project-tools">{back}{previous}{next}</div>;
  }

  private readPage(pages: number[], path: string) {

    const line = pages[pages.length - 1];
    this.setState({ kind: 'read', path, line: String(line), pages, result: { text: '' } });
    void this.submit({ phase: 'inspect', query: { kind: 'read', path, line } });
  }

  private returnToSearch() {

    const { search } = this.state;

    if (search) {
      this.setState({ kind: 'search', path: search.path, keyword: search.text, line: '1', pages: [], result: { text: '' } });
      void this.submit({ phase: 'inspect', query: { kind: 'search', ...search } });
    }
  }

  private gitButton([kind, label]: string[]) {

    return <button key={kind} aria-pressed={kind === this.state.kind} disabled={this.state.bBusy}
      onClick={this.query.bind(this, kind)}>{label}</button>;
  }

  private query(kind: string) {

    const { path, keyword, line } = this.state;

    const bSearch = kind === 'find' || kind === 'search';

    const text = bSearch ? keyword : '';
    let scope = path.trim().replaceAll('\\', '/').replace(/\/$/u, '');

    if (kind === 'branches' || kind === 'remotes') {
      scope = '';
    }

    if (kind === 'read') {
      const first = Number(line);

      if (!Number.isInteger(first)) {
        this.setState({ error: '起始行须为整数。' });
      } else if (first < 1 || first > maxSourceLine) {
        this.setState({ error: '起始行须在 1 至 ' + maxSourceLine + ' 之间。' });
      } else {
        this.readPage([first], scope);
      }
    } else {
      const search = kind === 'search' ? { path: scope, text } : undefined;
      this.setState({ kind, search, pages: [], result: { text: '' } });
      void this.submit({ phase: 'inspect', query: { kind, path: scope, text } });
    }
  }

  private browse(path: string) {

    const kind = path.endsWith('/') ? 'list' : 'read';
    const target = path.replace(/\/$/u, '');
    const pages = kind === 'read' ? [1] : [];
    this.setState({ kind, path: target, line: '1', pages, search: undefined, result: { text: '' } });
    void this.submit({ phase: 'inspect', query: { kind, path: target } });
  }

  private file(name: string) {

    return <button key={name} className="bare" disabled={this.state.bBusy} onClick={this.browse.bind(this, name)}>
      {name.endsWith('/') ? <Folder/> : <FileCode2/>}<span>{name}</span>
    </button>;
  }

  private resultText() {

    const { result, tab } = this.state;
    let files: string[] = [];
    let body;

    if (tab === 'code') {
      files = result.choices ?? [];
    }

    if (files.length) {
      body = <div className="cm-project-files">
        {files.map(this.file.bind(this))}
        {result.text.includes('… 已达') && <small>请指定子目录查看更多。</small>}
      </div>;
    } else if (result.text) {
      body = <>
        <pre ref={this.output} tabIndex={0}>{this.resultBody(result)}</pre>
        {tab !== 'checks' && this.citationTools()}
      </>;
    }

    return body;
  }

  private resultBody(result: ProjectResult) {

    const matches = result.matches ?? [];
    let body;

    if (matches.length) {
      body = <>
        {matches.map(this.searchHit.bind(this))}
        {result.bLimited && <small>已达本次查询上限，请缩小范围或调整关键词。</small>}
      </>;
    } else {
      body = result.text;
    }

    return body;
  }

  private searchHit(match: SourceMatch) {

    const { path, line, excerpt } = match;
    const location = path + ':' + line;

    return <span key={location} className="cm-hit">
      <button className="bare" title="从此行读取" disabled={this.state.bBusy}
        onClick={this.readPage.bind(this, [line], path)}>{location}</button>{'  '}{excerpt}{'\n'}
    </span>;
  }

  private citationTools() {

    return this.props.spec.cite && <div className="line cm-project-tools">
      <small>可选中一段内容引用，发送前能编辑。</small>
      <span className="spacer"/>
      <button onClick={this.quote.bind(this)}><CornerUpLeft/>引用到会话</button>
    </div>;
  }

  private quote() {

    const { spec, snapshot, close } = this.props;

    if (this.output.current) {
      const text = trimmedSelection(this.output.current) || this.state.result.text;
      const length = snapshot.library.draft.text.length + text.replaceAll('\n', '\n> ').length;

      if (length > 15990) {
        this.setState({ error: '引用内容超出输入框容量，请先选取较短的片段。' });
      } else if (spec.cite) {
        spec.cite(text);
        close();
      }
    }
  }

  private recipe(item: RecipeInfo) {

    return <article className="cm-project-card" key={item.id}>
      <div><strong>{item.label}</strong><small>{item.detail}</small></div>
      <button disabled={this.state.bBusy} onClick={this.prepareRecipe.bind(this, item)}>
        预览{actionName(item.action)}</button>
    </article>;
  }

  private prepareRecipe(recipe: RecipeInfo) {

    const folder = this.state.path.trim().replaceAll('\\', '/');
    const intent = { action: recipe.action, recipe: recipe.id, folder };
    void this.submit({ phase: 'prepare', intent });
  }

  private publishTools(kind: string, names: string[]) {

    const { bBusy } = this.state;
    let body;

    if (kind === 'status') {
      body = <>
        {!!names.length && <fieldset disabled={bBusy}>
          <legend>仅提交勾选的文件</legend>
          <div className="cm-project-files">{names.map(fileOption)}</div>
          <textarea name="message" placeholder="提交说明" aria-label="提交说明" maxLength={2000}/>
          <button type="button" disabled={bBusy} onClick={this.prepareGit.bind(this, 'commit')}>
            <GitCommitHorizontal/>预览提交</button>
        </fieldset>}
        <button type="button" disabled={bBusy} onClick={this.query.bind(this, 'remotes')}><Upload/>推送已提交的版本</button>
      </>;
    } else if (kind === 'remotes') {
      body = !!names.length && <fieldset disabled={bBusy}>
        <legend>单独推送已提交的版本</legend>
        <label>推送远端<select name="remote">{names.map(remoteOption)}</select></label>
        <label>目标分支<input name="branch" placeholder="例如 main" maxLength={250}/></label>
        <button type="button" disabled={bBusy} onClick={this.prepareGit.bind(this, 'push')}><Upload/>预览推送</button>
      </fieldset>;
    }

    return <form className="cm-form" ref={this.selection} onSubmit={preventSubmit}>{body}</form>;
  }

  private prepareGit(action: string) {

    if (this.selection.current) {
      const data = new FormData(this.selection.current);
      const files = data.getAll('files').map(String);
      const intent = {
        action, files, message: String(data.get('message') ?? ''),
        remote: String(data.get('remote') ?? ''), branch: String(data.get('branch') ?? ''),
      };
      void this.submit({ phase: 'prepare', intent });
    }
  }

  private confirmation(result: ProjectResult) {

    const { action, token } = result;
    const label = actionName(action ?? '');
    const command = { action, token, phase: 'confirm' };
    const { bBusy } = this.state;
    return <div className="cm-project-preview">
      <h3>核对本次{label}</h3>
      <pre tabIndex={0}>{result.text}</pre>
      <small>只对上方操作生效，3 分钟内有效。内容有变化时需要重新预览。</small>
      <div className="buttons">
        <button disabled={bBusy} onClick={this.cancelPreview.bind(this)}>取消</button>
        <button className="primary" disabled={bBusy} onClick={this.submit.bind(this, command)}>确认{label}</button>
      </div>
    </div>;
  }

  private cancelPreview() {

    void this.channel.discard();
    this.setState({ preview: undefined, error: '' });
  }

  private history() {

    const runs = latestRuns(this.props);
    return <>
      {this.state.result.text && <small role="status">{this.state.result.text}</small>}
      {!runs.length && <small>当前会话还没有运行记录。</small>}
      {runs.map(this.receipt.bind(this))}
    </>;
  }

  private receipt(record: ProjectRun, index: number) {

    const { id, label, status, host, started, task, output } = record;
    const command = { phase: 'cancel', token: id };
    return <details key={id} className="cm-record" open={index === 0}>
      <summary>{label} · <strong>{status}</strong></summary>
      <small>{dateText(started)} · {host} 确认 {task}</small>
      {status === '运行中' && <button disabled={this.state.bBusy}
        onClick={this.submit.bind(this, command)}>请求停止</button>}
      {output && <pre tabIndex={0}>{output}</pre>}
    </details>;
  }
}

function preventSubmit(event: SyntheticEvent<HTMLFormElement>) {

  event.preventDefault();
}
