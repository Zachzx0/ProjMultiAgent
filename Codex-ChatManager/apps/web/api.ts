import { App } from '@modelcontextprotocol/ext-apps';
import { version } from '../../plugins/codex-hub/plugin.json';
import { Appearance } from './theme';

export class HubError extends Error {
  public code: string;

  public constructor(message: string, code = 'disconnected') {

    super(message);
    this.code = code;
  }
}

export class Connection extends EventTarget {
  public readonly bEmbedded = window.parent !== window;

  public readonly appearance: Appearance;

  public initialSession = '';

  private readonly app = new App({ name: 'codex-hub', version }, {}, { autoResize: false });

  private token = '';

  private socket?: WebSocket;

  private timer?: number;

  private bConnected = false;

  public constructor() {

    super();
    this.appearance = new Appearance(this.app);
  }

  public async start() {

    if (this.bConnected) {
      return;
    }

    this.appearance.start();

    if (this.bEmbedded) {
      await this.app.connect(undefined, { timeout: 8000 });
      this.appearance.apply();
      this.timer = window.setInterval(this.notify.bind(this), 12000);
    } else {
      const key = 'hub-access';

      if (location.hash) {
        const [token, query] = location.hash.slice(1).split('?');
        this.initialSession = new URLSearchParams(query).get('session') ?? '';
        sessionStorage.setItem(key, token);
        history.replaceState(null, '', location.pathname);
      }

      this.token = sessionStorage.getItem(key) ?? '';

      if (!this.token) {
        throw new HubError('请从本机服务输出的完整启动链接打开 Codex Hub。');
      }

      this.connectSocket();
    }

    this.bConnected = true;
  }

  public close() {

    this.bConnected = false;
    this.appearance.close();
    window.clearInterval(this.timer);

    if (this.socket) {
      this.socket.close();
    }

    if (this.bEmbedded) {
      void this.app.close();
    }
  }

  public async call<T>(name: string, args: object = {}): Promise<T> {

    let result: Record<string, unknown>;

    if (name === 'local_send') {
      const bytes = new TextEncoder().encode(JSON.stringify({ name, args })).length;

      if (bytes > 12582912) {
        throw new HubError('本条消息和附件合计超过 12 MB，请删除部分附件后再发送。', 'invalid');
      }
    }

    if (this.bEmbedded) {
      const output = await this.app.callServerTool({ name, arguments: { ...args } });
      result = output.structuredContent ?? { error: '宿主没有返回结构化数据，请使用本机网页。' };
    } else {
      const response = await fetch('/api', {
        method: 'POST', headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, args }),
      });

      if (response.status === 401 || response.status === 403) {
        throw new HubError('本机连接已过期，请重新打开启动链接。');
      }

      result = await response.json();
    }

    if (result.error) {
      throw new HubError(String(result.error), String(result.code));
    }

    return result as T;
  }

  private notify() {

    if (!document.hidden) {
      this.dispatchEvent(new Event('refresh'));
    }
  }

  private connectSocket() {

    this.socket = new WebSocket('ws://' + location.host + '/events', ['codex-hub', this.token]);
    this.socket.onmessage = this.message.bind(this);
    this.socket.onclose = this.reconnect.bind(this);
    this.socket.onopen = this.online.bind(this);
  }

  private online() {

    this.dispatchEvent(new Event('online'));
  }

  private message(event: MessageEvent<string>) {

    if (event.data.startsWith('live/')) {
      this.dispatchEvent(new CustomEvent('live', { detail: event.data.slice(5) }));
    } else {
      this.notify();
    }
  }

  private reconnect() {

    if (this.bConnected) {
      this.dispatchEvent(new Event('offline'));
      this.timer = window.setTimeout(this.connectSocket.bind(this), 2500);
    }
  }
}
