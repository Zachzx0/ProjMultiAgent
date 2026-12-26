import { Component, type ChangeEvent, type MouseEvent } from 'react';
import { ArrowUpRight, FileDown, Search } from 'lucide-react';
import { errorText } from '../../../packages/chatmanager/protocol';
import type { Hit, Preview } from '../../../packages/chatmanager/records';
import { Frame, type ModalProps } from './forms';

interface Results {
  kind: string;

  text: string;

  error: string;

  bLoading: boolean;

  bSaving: boolean;

  hits: Hit[];

  file: string;

  line: string;

  selection: string;

  next: number;

  preview?: Preview;

  path: string;
}

const titles = new Map([
  ['search', '搜索当前需求'], ['context', '本地上下文'], ['history', '引用 Codex 历史'],
  ['preview', '推送到上级讨论'], ['exportPreview', '导出 Markdown'],
]);

export class LookupWindow extends Component<ModalProps, Results> {
  public override state: Results = {
    kind: this.props.spec.kind, text: '', error: '', bLoading: true, bSaving: false,
    hits: [], file: '', line: '', selection: '', next: 0, path: '',
  };

  private serial = 0;

  private readonly cursor = this.props.snapshot.library.focus.cursor;

  public override componentDidMount() {

    let kind = this.props.spec.kind;

    if (kind === 'context') {
      kind = 'list';
    }

    void this.read(kind);
  }

  public override componentDidUpdate(old: ModalProps) {

    if (this.props.spec.kind === 'context') {
      if (old.snapshot.library.revision !== this.props.snapshot.library.revision) {
        void this.read(this.state.kind, this.state.text);
      }
    }
  }

  public override render() {

    const { spec } = this.props;
    const { bLoading, hits, preview, kind, path, error, next } = this.state;
    const rows = hits.map(this.row.bind(this));
    let body;

    if (path) {
      body = <p>文件已导出到<br/>{path}</p>;
    } else if (preview) {
      body = this.preview(preview);
    } else if (!bLoading) {
      body = <div className="cm-results">
        {rows}
        {!rows.length && !error && <p>未找到符合条件的记录。</p>}
        {next > 0 && <button onClick={this.read.bind(this, kind, '', next)}>继续查找</button>}
      </div>;
    }

    return <Frame title={titles.get(spec.kind) ?? '查找'} close={this.dismiss.bind(this)}>
      {this.tools()}
      {bLoading && <small role="status">正在读取本机记录…</small>}
      {error && <p role="alert" className="alert">{error}</p>}
      {body}
      {kind === 'transcript' && this.excerptActions()}
    </Frame>;
  }

  private tools() {

    const { spec } = this.props;
    const { kind, text } = this.state;
    let tools;

    if (spec.kind === 'search' || spec.kind === 'context') {
      const bContext = spec.kind === 'context';
      const placeholder = bContext ? '在本会话与祖先中查找' : '输入关键词，搜索会话名称和消息';
      tools = <div className="cm-form">
        {bContext && <>
          <p>仅检索当前会话与祖先。引用会放入输入区，核对后再发送。</p>
          <div className="line">
            <button aria-pressed={kind === 'list'} onClick={this.read.bind(this, 'list', '', 0)}>可读会话</button>
            <button aria-pressed={kind === 'materials'} onClick={this.read.bind(this, 'materials', '', 0)}>默认加载</button>
          </div>
        </>}
        <label className="cm-search"><Search/>
          <input type="search" aria-label={placeholder} placeholder={placeholder} value={text}
            autoFocus onChange={this.type.bind(this)}/></label>
      </div>;
    } else if (kind === 'history') {
      tools = <p>只列出此项目的本机 Codex 记录。选取文字并确认后会新建讨论，原会话保持不变。</p>;
    } else if (kind === 'transcript') {
      tools = <p>在以下消息中选中需要引用的文字。</p>;
    }

    return tools;
  }

  private row(hit: Hit) {

    const { kind } = this.state;
    let row;

    if (kind === 'transcript') {
      row = <div key={hit.id} className="cm-card"><small>{hit.title}</small>
        <textarea value={hit.text} aria-label={hit.title + '原文'} readOnly rows={4}
          onSelect={this.selection.bind(this, hit)}/></div>;
    } else if (kind === 'history') {
      row = <button key={hit.id} onClick={this.source.bind(this, hit)}><span>
        <b>{hit.title || '本机会话'}</b><small>{hit.text}</small></span><ArrowUpRight/></button>;
    } else if (this.props.spec.kind === 'context') {
      row = <div className="cm-card" key={hit.id + '/' + hit.text}>
        <small>{hit.title}</small><div>{hit.text || '未填写'}</div>
        {kind !== 'list' && !!hit.text && <button onClick={this.cite.bind(this, hit)}>引用到输入区</button>}
      </div>;
    } else {
      row = <button key={hit.id} onClick={this.jump.bind(this, hit)}>
        <span><b>{hit.title}</b><small>{hit.text.slice(0, 180)}</small></span><ArrowUpRight/></button>;
    }

    return row;
  }

  private cite(hit: Hit, event: MouseEvent<HTMLButtonElement>) {

    const { spec, close, snapshot } = this.props;

    if (event.isTrusted) {
      if (spec.cite) {
        const quote = hit.title + '\n' + hit.text;
        const length = quote.replaceAll('\n', '\n> ').length + 4;

        if (snapshot.library.draft.text.length + length > 16000) {
          this.setState({ error: '引用内容过长，请复制需要的部分。' });
        } else {
          spec.cite(quote);
          close();
        }
      }
    }
  }

  private selection(hit: Hit, event: React.SyntheticEvent<HTMLTextAreaElement>) {

    const { selectionStart, selectionEnd, value } = event.currentTarget;
    this.setState({ line: hit.id, selection: value.slice(selectionStart, selectionEnd).trim() });
  }

  private source(hit: Hit) {

    this.setState({ file: hit.id }, this.read.bind(this, 'transcript'));
  }

  private excerptActions() {

    const { selection, bLoading } = this.state;
    let bDisabled = !selection;

    if (bLoading) {
      bDisabled = true;
    }

    return <div className="buttons">
      <button onClick={this.read.bind(this, 'history', '', 0)}>返回列表</button>
      <button disabled={bDisabled} className="primary" onClick={this.read.bind(this, 'excerpt', selection, 0)}>预览选文</button>
    </div>;
  }

  private preview(preview: Preview) {

    const { kind, bSaving } = this.state;
    let action = '确认推送';
    let notice = '确认后下列分支和将来新增的后代都能检索此结论。原始会话仍保持隔离。';

    if (kind === 'excerpt') {
      action = '引用并新建讨论';
      notice = '仅把下方选文和来源定位带入新讨论。';
    } else if (kind === 'exportPreview') {
      action = '导出文件';
      notice = '仅导出说明、已确认的需求级决定和各计划最新确认版本。新文件保存在本机下载目录。';
    }

    return <div className="cm-form">
      <p>{notice}</p><b>{preview.title}</b><pre>{preview.text}</pre>
      {preview.names.length > 0 && <small>{preview.names.join('、')}</small>}
      <div className="buttons">
        <button disabled={bSaving} onClick={this.dismiss.bind(this)}>取消</button>
        <button className="primary" disabled={bSaving} onClick={this.apply.bind(this, preview)}>
          {kind === 'exportPreview' && <FileDown/>}{action}
        </button>
      </div>
    </div>;
  }

  private async dismiss() {

    const { preview, bSaving, path } = this.state;

    if (!bSaving) {
      try {
        if (preview) {
          if (!path) {
            await this.props.call({ op: 'query', cursor: this.cursor, kind: 'dismiss', token: preview.token });
          }
        }
      } catch (error) {
        // 离线时后台连接和预览会一并失效。
        console.warn('ChatManager 未收到取消回执', errorText(error));
      } finally {
        this.props.close();
      }
    }
  }

  private async apply(preview: Preview, event: MouseEvent<HTMLButtonElement>) {

    const { spec, call, close, snapshot } = this.props;
    const { book } = spec;

    if (event.isTrusted) {
      this.setState({ bSaving: true, error: '' });

      try {
        if (this.state.kind === 'exportPreview') {
          const data = await call({ op: 'query', cursor: this.cursor, kind: 'export', token: preview.token });

          if (data.lookup) {
            this.setState({ path: data.lookup.path ?? '', bSaving: false });
          }
        } else if (book) {
          const action = this.state.kind === 'excerpt' ? 'import' : 'publish';
          await call({
            op: 'change', action, id: crypto.randomUUID(), requirement: book.id, version: book.version,
            session: snapshot.library.focus.session, target: spec.target ?? '', token: preview.token,
          });
          close();
        }
      } catch (error) {
        this.setState({ bSaving: false, error: errorText(error) });
      }
    }
  }

  private jump(hit: Hit) {

    const { navigate, close, snapshot } = this.props;
    close();
    navigate(snapshot.library.focus.requirement, hit.session, hit.id);
  }

  private type(event: ChangeEvent<HTMLInputElement>) {

    void this.read('search', event.target.value);
  }

  private async read(kind: string, text = '', offset = 0) {

    const { spec, call } = this.props;
    const input: Record<string, unknown> = { op: 'query', cursor: this.cursor, kind, text, offset };

    if (spec.kind === 'context') {
      delete input.offset;
      input.op = 'context';
    } else if (kind === 'preview') {
      input.target = spec.target;
    } else if (kind === 'transcript') {
      input.target = this.state.file;
    } else if (kind === 'excerpt') {
      input.token = this.state.file;
      input.target = this.state.line;
    }

    this.serial += 1;
    const request = this.serial;
    this.setState({ bLoading: true, text, kind, error: '', selection: '', preview: undefined });

    try {
      const { lookup } = await call(input);

      if (request === this.serial) {
        if (lookup) {
          this.setState({ hits: lookup.hits ?? [], preview: lookup.preview, next: lookup.next ?? 0, bLoading: false });
        }
      }
    } catch (error) {
      if (request === this.serial) {
        this.setState({ hits: [], error: errorText(error), bLoading: false });
      }
    }
  }
}
