import {
  Component, createRef, type KeyboardEvent as ReactKey, type MouseEvent as ReactMouse,
  type PointerEvent as ReactPointer, type CSSProperties,
} from 'react';
import { CircleAlert, LoaderCircle, X } from 'lucide-react';
import { defaultQuery, type Summary, type Detail, type Query, type Catalog, type ResultPage } from '../../packages/protocol/types';
import { Connection, HubError } from './api';
import { Sidebar } from './sidebar';
import { Conversation } from './conversation';
import { Dialogs, Menu } from './dialogs';

const emptyCatalog: Catalog = {
  projects: [], workspaces: [], facets: {}, saved: [], diagnostics: [], bScanning: false, bDemo: false, count: 0,
};

interface View {
  catalog: Catalog;

  query: Query;

  search: string;

  page: ResultPage;

  detail?: Detail;

  pendingId?: string;

  target?: Summary;

  modal: string;

  bMobileDetail: boolean;

  bLoading: boolean;

  bOffline: boolean;

  bReady: boolean;

  notice: string;

  error: string;

  ratio: number;

  x: number;

  y: number;
}

export interface Owned {
  host: Manager;
}

function matchesSession(id: string, item: Summary) {

  return item.id === id;
}

function combine(a: Detail, b: Detail): Detail {

  const results = new Map();

  for (const message of [...a.messages, ...b.messages]) {
    results.set(message.seq, message);
  }

  return { ...b, bEarlier: a.bEarlier, messages: [...results.values()] };
}

export class Manager extends Component<Record<string, never>, View> {
  public override state: View = {
    catalog: emptyCatalog, query: defaultQuery(), search: '', page: { sessions: [], total: 0 }, modal: '',
    bMobileDetail: false, bLoading: true, bOffline: false, bReady: false,
    notice: '', error: '', ratio: 32, x: 0, y: 0,
  };

  public readonly api = new Connection();

  public readonly sidebar = createRef<Sidebar>();

  public readonly conversation = createRef<Conversation>();

  private queryTimer?: number;

  private noticeTimer?: number;

  private refreshTimer?: number;

  private request = 0;

  private selection = 0;

  private selected = '';

  private bResizing = false;

  private bDisposed = false;

  private readonly onKey = this.keyDown.bind(this);

  private readonly onRefresh = this.scheduleRefresh.bind(this);

  public override componentDidMount() {

    document.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onRefresh);
    this.api.addEventListener('refresh', this.onRefresh);
    this.api.addEventListener('offline', this.disconnected.bind(this));
    this.api.addEventListener('online', this.connected.bind(this));
    void this.connect();
  }

  public override componentWillUnmount() {

    this.bDisposed = true;
    this.api.close();
    document.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onRefresh);
    window.clearTimeout(this.queryTimer);
    window.clearTimeout(this.noticeTimer);
    window.clearTimeout(this.refreshTimer);
  }

  public override render() {

    const { modal, bMobileDetail, error, notice, ratio, bLoading, bReady, bOffline } = this.state;
    const style = { '--ratio': ratio + '%' } as CSSProperties;
    const mode = this.api.bEmbedded ? ' embedded' : '';

    return <div className={'app' + mode + (bMobileDetail ? ' show-detail' : '')} style={style}>
      <Sidebar host={this} ref={this.sidebar} />
      <div role="separator" aria-label="调整列表宽度" aria-orientation="vertical" aria-valuenow={Math.round(ratio)}
        tabIndex={0} className="splitter" onPointerDown={this.beginResize.bind(this)} onPointerMove={this.resize.bind(this)}
        onLostPointerCapture={this.endResize.bind(this)} onKeyDown={this.resizeKey.bind(this)} />
      <Conversation host={this} ref={this.conversation} />
      {modal === 'menu' && <Menu host={this} />}
      {modal && modal !== 'menu' && <Dialogs key={modal} host={this} />}
      {bLoading && !bReady && <div className="loading"><LoaderCircle className="spin"/>正在连接本机服务</div>}
      {bOffline && <div className="offline">连接中断 · 正在重新连接，未重发请求</div>}
      {(notice || error) && <aside className={'notice' + (error ? ' problem' : '')} role="status">
        {error && <CircleAlert size={17} />}{error || notice}
        {error && <button onClick={this.retry.bind(this)}>刷新</button>}
        <button className="bare" aria-label="关闭提示" onClick={this.clearNotice.bind(this)}><X size={15}/></button>
      </aside>}
    </div>;
  }

  public async connect() {

    try {
      await this.api.start();
      await this.refresh();
    } catch (error) {
      this.warn(error);
      this.setState({ bLoading: false });
    }
  }

  public async refresh() {

    this.request += 1;
    const revision = this.request;
    const { query, page } = this.state;
    const length = Math.min(150, Math.max(query.limit, page.sessions.length));

    try {
      const [catalog, result] = await Promise.all([
        this.api.call<Catalog>('list_projects'),
        this.api.call<ResultPage>('list_sessions', { ...query, limit: length, offset: 0 }),
      ]);

      while (result.sessions.length < Math.min(result.total, page.sessions.length)) {
        if (revision !== this.request) {
          break;
        }

        const next = await this.api.call<ResultPage>('list_sessions', { ...query, offset: result.sessions.length });

        if (!next.sessions.length) {
          break;
        }

        result.sessions.push(...next.sessions);
      }

      if (revision === this.request) {
        this.setState({ catalog, page: result, bReady: true, bLoading: false });

        if (!this.selected) {
          if (this.api.initialSession) {
            const id = this.api.initialSession;
            this.api.initialSession = '';
            await this.select({ id, anchor: -1 });
          } else if (result.sessions.length) {
            await this.select(result.sessions[0], false);
          }
        } else if (this.state.detail) {
          if (this.state.detail.session.id === this.selected) {
            await this.refreshSelected(this.state.detail, revision);
          }
        }
      }
    } catch (error) {
      if (revision === this.request) {
        this.warn(error);
        this.setState({ bLoading: false });
      }
    }
  }

  public async loadMore() {

    const { query, page } = this.state;
    const revision = this.request;

    try {
      const next = await this.api.call<ResultPage>('list_sessions', { ...query, offset: page.sessions.length });

      if (revision === this.request) {
        this.setState({ page: { ...next, sessions: [...page.sessions, ...next.sessions] } });
      }
    } catch (error) {
      if (revision === this.request) {
        this.warn(error);
      }
    }
  }

  public setQuery(query: Query) {

    window.clearTimeout(this.queryTimer);
    this.request += 1;
    this.selection += 1;
    this.selected = '';
    this.setState({ query, search: query.q, page: { sessions: [], total: 0 }, detail: undefined, pendingId: undefined,
      modal: '', bMobileDetail: false, bLoading: true }, this.reloadList.bind(this));
  }

  public search(value: string) {

    this.setState({ search: value });
    window.clearTimeout(this.queryTimer);
    this.queryTimer = window.setTimeout(this.applySearch.bind(this), 210);
  }

  public async select(item: { id: string; anchor: number }, bNavigate = true) {

    this.selection += 1;
    const revision = this.selection;
    this.selected = item.id;

    const { detail } = this.state;
    const bSwitching = !detail || detail.session.id !== item.id;
    const pendingId = bSwitching ? item.id : undefined;
    this.setState({ pendingId, bMobileDetail: bNavigate, modal: '', error: '' });

    try {
      const detail = await this.api.call<Detail>('hub_detail', { id: item.id, anchor: item.anchor });

      if (revision === this.selection) {
        detail.session.anchor = item.anchor;
        this.setState({ detail, pendingId: undefined }, this.locate.bind(this));
      }
    } catch (error) {
      if (revision === this.selection) {
        this.selected = detail ? detail.session.id : '';
        this.setState({ pendingId: undefined, bMobileDetail: false });
        this.warn(error);
      }
    }
  }

  public async showLatest(id: string) {

    if (this.selected === id) {
      if (this.state.detail) {
        const { session, bLater } = this.state.detail;

        if (session.anchor >= 0 || bLater) {
          await this.select({ id, anchor: -1 });
        } else if (this.conversation.current) {
          this.conversation.current.locate();
        }
      }
    }
  }

  public refreshRuntime(id: string, runtime: string) {

    const { detail, page } = this.state;

    if (detail) {
      if (detail.session.id === id) {
        const session = { ...detail.session, runtime, confirmed: Date.now() };
        const sessions = page.sessions.slice();
        const index = sessions.findIndex(matchesSession.bind(null, id));

        if (index !== -1) {
          sessions[index] = session;
        }

        this.setState({ detail: { ...detail, session }, page: { ...page, sessions } });

        if (['idle', 'error', 'terminated'].includes(runtime)) {
          this.scheduleRefresh();
        }
      }
    }
  }

  public async moreMessages(bEarlier: boolean) {

    const { detail } = this.state;

    if (detail) {
      await this.readPage(detail, bEarlier);
    }
  }

  public menu(item: Summary, event: ReactMouse) {

    event.preventDefault();
    const x = Math.max(8, Math.min(event.clientX, window.innerWidth - 228));
    const y = Math.max(8, Math.min(event.clientY, window.innerHeight - 470));
    this.setState({ modal: 'menu', target: item, x, y });
  }

  public open(modal: string, item?: Summary) {

    this.setState({ modal, target: item });
  }

  public dismiss() {

    this.setState({ modal: '' });
  }

  public goBack() {

    this.setState({ bMobileDetail: false });
  }

  public async mutate(name: string, args: object, message = '') {

    let bSuccess = false;

    try {
      await this.api.call(name, { ...args, requestId: crypto.randomUUID() });
      bSuccess = true;

      if (message) {
        this.notify(message);
        this.dismiss();
      }

      await this.refresh();
    } catch (error) {
      this.warn(error);

      if (error instanceof HubError) {
        if (error.code === 'version_conflict') {
          this.dismiss();
          await this.refresh();
        }
      }
    }

    return bSuccess;
  }

  public async copy(value: string, message = '已复制') {

    try {
      await navigator.clipboard.writeText(value);
      this.dismiss();
      this.notify(message);
    } catch {
      this.warn(new Error('当前窗口没有剪贴板权限，请选择文本后手动复制。'));
    }
  }

  public warn(problem: unknown) {

    const error = problem instanceof Error ? problem.message : '请求失败';
    this.setState({ error, notice: '' });
  }

  public notify(notice: string) {

    this.setState({ notice, error: '' });
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(this.clearNotice.bind(this), 3000);
  }

  private async readPage(detail: Detail, bEarlier: boolean) {

    const revision = this.selection;
    const id = detail.session.id;
    const first = detail.messages[0];
    const last = detail.messages[detail.messages.length - 1];
    const args = bEarlier ? { id, before: first.seq } : { id, after: last.seq };

    try {
      const more = await this.api.call<Detail>('hub_detail', args);

      if (revision === this.selection && id === this.selected) {
        const result = bEarlier ? combine(more, detail) : combine(detail, more);
        result.session.anchor = detail.session.anchor;

        if (this.conversation.current) {
          this.conversation.current.keepPosition(bEarlier);
        }

        this.setState({ detail: result }, this.restorePosition.bind(this));
      }
    } catch (error) {
      this.warn(error);
    }
  }

  private async refreshSelected(previous: Detail, request: number) {

    const { id, anchor } = previous.session;
    const revision = this.selection;
    const next = await this.api.call<Detail>('hub_detail', { id, anchor });

    if (revision === this.selection && request === this.request) {
      next.session.anchor = anchor;
      let detail = next;

      if (previous.messages.length > next.messages.length) {
        if (previous.bLater) {
          detail = { ...previous, session: next.session, history: next.history };
        } else {
          detail = combine(previous, next);
        }
      }

      this.setState({ detail });
    }
  }

  private reloadList() {

    if (this.sidebar.current) {
      this.sidebar.current.top();
    }

    void this.refresh();
  }

  private applySearch() {

    this.setQuery({ ...this.state.query, q: this.state.search.trim() });
  }

  private keyDown(event: KeyboardEvent) {

    if (event.key === 'Escape') {
      if (this.state.modal) {
        this.dismiss();
      } else {
        this.goBack();
      }
    } else if (event.ctrlKey || event.metaKey) {
      if (event.key === 'k') {
        event.preventDefault();

        if (this.sidebar.current) {
          this.goBack();
          this.sidebar.current.focusSearch();
        }
      }
    }
  }

  private locate() {

    if (this.conversation.current) {
      this.conversation.current.locate();
    }
  }

  private restorePosition() {

    if (this.conversation.current) {
      this.conversation.current.restorePosition();
    }
  }

  private scheduleRefresh() {

    if (!this.bDisposed) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(this.refresh.bind(this), 200);
    }
  }

  private disconnected() {

    if (!this.bDisposed) {
      this.setState({ bOffline: true });
    }
  }

  private connected() {

    this.setState({ bOffline: false });
    this.scheduleRefresh();
  }

  private retry() {

    this.clearNotice();
    void this.connect();
  }

  private clearNotice() {

    this.setState({ notice: '', error: '' });
  }

  private beginResize(event: ReactPointer) {

    event.currentTarget.setPointerCapture(event.pointerId);
    this.bResizing = true;
  }

  private resize(event: ReactPointer) {

    if (this.bResizing) {
      this.setRatio((event.clientX / window.innerWidth) * 100);
    }
  }

  private endResize() {

    this.bResizing = false;
  }

  private resizeKey(event: ReactKey) {

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      this.setRatio(this.state.ratio + (event.key === 'ArrowLeft' ? -2 : 2));
    }
  }

  private setRatio(ratio: number) {

    this.setState({ ratio: Math.max(24, Math.min(ratio, 51)) });
  }
}
