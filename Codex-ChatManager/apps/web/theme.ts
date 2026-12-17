import { applyDocumentTheme, type App } from '@modelcontextprotocol/ext-apps';

const storageKey = 'codex-hub.appearance';

function preference(value: string) {

  return value === 'dark' || value === 'light' ? value : 'auto';
}

export class Appearance {
  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');

  private readonly refresh = this.apply.bind(this);

  private readonly app: App;

  private mode = 'auto';

  public constructor(app: App) {

    this.app = app;

    try {
      this.mode = preference(window.localStorage.getItem(storageKey) ?? '');
    } catch {
      /* 嵌入面板可能没有独立的浏览器存储。 */
    }
  }

  public get choice() {

    return this.mode;
  }

  public start() {

    this.media.addEventListener('change', this.refresh);
    this.app.addEventListener('hostcontextchanged', this.refresh);
    this.apply();
  }

  public close() {

    this.media.removeEventListener('change', this.refresh);
    this.app.removeEventListener('hostcontextchanged', this.refresh);
  }

  public choose(value: string) {

    this.mode = preference(value);
    this.apply();

    try {
      if (this.mode === 'auto') {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, this.mode);
      }
    } catch {
      /* 存储不可用时，本次打开的面板仍然可以切换主题。 */
    }
  }

  public apply() {

    let theme = this.mode;
    const context = this.app.getHostContext();
    let bottom = 0;

    if (context) {
      if (context.safeAreaInsets) {
        bottom = Math.max(0, context.safeAreaInsets.bottom);
      }
    }

    document.documentElement.style.setProperty('--host-bottom', bottom + 'px');

    if (theme === 'auto') {
      if (context) {
        theme = context.theme ?? 'auto';
      }

      if (theme === 'auto') {
        theme = this.media.matches ? 'dark' : 'light';
      }
    }

    applyDocumentTheme(theme === 'dark' ? 'dark' : 'light');
  }
}
