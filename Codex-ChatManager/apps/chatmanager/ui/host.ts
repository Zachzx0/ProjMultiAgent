import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { DESKTOP, EDITOR, VERSION, type Envelope, type View } from '../../../packages/chatmanager/protocol';
import { desktopBottom, inlineHeight, nextDisplay } from './desktop-layout';

interface VsCodeApi {
  postMessage(input: object): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

interface Operation {
  resolve: (view: View) => void;

  reject: (error: Error) => void;

  timeout: number;
}

export interface Host {
  readonly name: string;

  readonly bCanRetry?: boolean;

  start(onDisplay: (target: string) => void): Promise<View>;

  switchDisplay?(target: string): Promise<void>;

  call(input: object): Promise<View>;

  rendered?(binding: string, topic: string): void;

  dispose(): void;
}

class EditorHost implements Host {
  public readonly name = EDITOR;

  private readonly vscode = acquireVsCodeApi();

  private readonly pending = new Map<string, Operation>();

  private readonly receive = this.handleMessage.bind(this);

  public async start() {

    window.addEventListener('message', this.receive);
    return this.call({ op: 'init' });
  }

  public async call(input: object) {

    const result = Promise.withResolvers<View>();
    const request = crypto.randomUUID();
    const timeout = window.setTimeout(this.expire.bind(this, request), 12000);
    this.pending.set(request, { timeout, resolve: result.resolve, reject: result.reject });
    this.vscode.postMessage({ request, input });
    return result.promise;
  }

  public rendered(binding: string, topic: string) {

    this.vscode.postMessage({ rendered: binding, topic });
  }

  public dispose() {

    window.removeEventListener('message', this.receive);

    for (const operation of this.pending.values()) {
      window.clearTimeout(operation.timeout);
    }

    this.pending.clear();
  }

  private handleMessage(event: MessageEvent<Envelope>) {

    const packet = event.data;
    const operation = this.pending.get(packet.request);

    if (operation) {
      this.pending.delete(packet.request);
      window.clearTimeout(operation.timeout);

      if (packet.data) {
        operation.resolve(packet.data);
      } else {
        operation.reject(new Error(packet.error ?? '编辑器连接异常。'));
      }
    }
  }

  private expire(id: string) {

    const operation = this.pending.get(id);

    if (operation) {
      this.pending.delete(id);
      operation.reject(new Error('编辑器未响应，请检查工作区连接。'));
    }
  }
}

class DesktopHost implements Host {
  public readonly name = DESKTOP;

  private readonly app = new App(
    { name: 'chatmanager', version: VERSION },
    { availableDisplayModes: ['inline', 'fullscreen'] },
    { autoResize: false },
  );

  private readonly issued = Promise.withResolvers<string>();

  private readonly visibility = this.changeVisibility.bind(this);

  private readonly resize = this.adjustInsets.bind(this);

  private onDisplay?: (target: string) => void;

  private retryTimer = 0;

  private requestedHeight = 0;

  private bHeightSent = false;

  private view = '';

  private bConnected = false;

  public get bCanRetry() {

    return this.bConnected;
  }

  public async start(onDisplay: (target: string) => void) {

    this.onDisplay = onDisplay;
    await this.connectPanel();
    window.clearInterval(this.retryTimer);
    let data: View;

    try {
      const catalog = await this.call({ op: 'catalog' });
      data = await this.selectKnownProject(catalog);
    } catch (error) {
      // 等待用户重连时只保活面板，不反复连接旧后台，以免阻止它空闲退出。
      if (this.bConnected) {
        this.retryTimer = window.setInterval(this.visibility, 7000);
      }

      throw error;
    }

    return data;
  }

  public async switchDisplay(target: string) {

    const context = this.app.getHostContext();

    if (!context) {
      throw new Error('尚未取得可用的显示方式。');
    }

    if (!target || target !== nextDisplay(context)) {
      throw new Error('当前显示方式已改变，请重新选择。');
    }

    const mode = target === 'inline' ? 'inline' : 'fullscreen';
    const result = await this.app.requestDisplayMode({ mode }, { timeout: 5000 });

    if (result.mode !== mode) {
      throw new Error('Codex 保留了当前显示方式。');
    }
  }

  public async call(input: object) {

    if (!this.bConnected) {
      throw new Error('请从 Codex 桌面端重新打开 ChatManager。');
    }

    const result = await this.app.callServerTool(
      { name: 'chatmanager_panel', arguments: { view: this.view, input } }, { timeout: 12000 },
    );

    if (result.isError) {
      const item = result.content[0];
      let message = '桌面面板无法处理请求。';

      if (item && item.type === 'text') {
        message = item.text;
      }

      throw new Error(message);
    }

    if (!result.structuredContent) {
      throw new Error('宿主没有转交面板数据，已停止操作。');
    }

    return result.structuredContent as unknown as View;
  }

  public dispose() {

    void this.close();
  }

  private async connectPanel() {

    if (this.bConnected) {
      return;
    }

    this.app.ontoolresult = this.acceptIdentity.bind(this);
    this.app.onteardown = this.close.bind(this);
    this.app.onhostcontextchanged = this.style.bind(this);
    await this.app.connect(undefined, { timeout: 10000 });
    this.style();

    const timer = window.setTimeout(this.missingIdentity.bind(this), 10000);

    try {
      this.view = await this.issued.promise;
    } finally {
      window.clearTimeout(timer);
    }

    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('resize', this.resize);
    this.bConnected = true;
  }

  private async selectKnownProject(data: View) {

    let view = data;

    for (const project of data.projects) {
      if (project.bApproved) {
        if (data.suggested === project.path) {
          view = await this.call({ op: 'choose', project: project.id });
          break;
        }
      }
    }

    return view;
  }

  private acceptIdentity(result: { _meta?: Record<string, unknown> }) {

    if (result._meta) {
      const view = result._meta['chatmanager/view'];

      if (typeof view === 'string') {
        this.issued.resolve(view);
      }
    }
  }

  private missingIdentity() {

    this.issued.reject(new Error('宿主未提供本次面板标识，已停用授权和确认。请关闭后重新打开。'));
  }

  private style() {

    const context = this.app.getHostContext();

    if (context) {
      document.documentElement.dataset.theme = context.theme ?? 'light';
      this.adjustInsets();
      void this.fitCard(context);

      if (this.onDisplay) {
        this.onDisplay(nextDisplay(context));
      }
    }
  }

  private adjustInsets() {

    const context = this.app.getHostContext();

    if (context) {
      const bottom = desktopBottom(context, window.innerWidth, window.innerHeight);
      document.documentElement.style.setProperty('--host-bottom', `${bottom}px`);
    }
  }

  private async fitCard(context: McpUiHostContext) {

    const height = inlineHeight(context);

    if (height !== this.requestedHeight) {
      this.requestedHeight = height;
      this.bHeightSent = false;
    }

    if (this.bHeightSent) {
      return;
    }

    if (height > 0) {
      try {
        await this.app.sendSizeChanged({ height });

        if (height === this.requestedHeight) {
          this.bHeightSent = true;
        }
      } catch (error) {
        console.warn('ChatManager 未能通知宿主调整卡片高度。', error);
      }
    }
  }

  private changeVisibility() {

    void this.call({ op: 'visibility', bHidden: document.hidden }).catch(console.warn);
  }

  private async close() {

    this.onDisplay = undefined;
    window.clearInterval(this.retryTimer);
    window.removeEventListener('resize', this.resize);

    if (this.bConnected) {
      document.removeEventListener('visibilitychange', this.visibility);

      try {
        await this.call({ op: 'close' });
      } catch {
        // 浏览器卸载可能先于工具返回，后台还会按最后在线时间回收。
      }

      this.bConnected = false;
    }

    this.requestedHeight = 0;
    this.bHeightSent = false;
    return {};
  }
}

export function createHost(): Host {

  let host: Host;

  if (typeof acquireVsCodeApi === 'function') {
    host = new EditorHost();
  } else {
    host = new DesktopHost();
  }

  return host;
}
