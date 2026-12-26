import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ViewColumn, window, type WebviewPanel } from 'vscode';
import { z } from 'zod';
import { parseDesktopCommand, errorText, idSchema, type Envelope, type Snapshot, type View } from '../../../packages/chatmanager/protocol';
import type { Channel } from '../../../packages/chatmanager/channel';

const request = z.strictObject({ request: idSchema, input: z.record(z.string(), z.unknown()) });
const rendered = z.strictObject({ rendered: idSchema, topic: z.string().max(36) });

function editorHtml() {

  const nonce = randomBytes(20).toString('hex');
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  const source = readFileSync(join(__dirname, 'index.html'), 'utf8');
  return source
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace('<style>', `<style nonce="${nonce}">`)
    .replace('<script>', `<script nonce="${nonce}">`);
}

export class Editor {
  private readonly panel: WebviewPanel;

  private readonly channel: Channel;

  private readonly binding: string;

  private readonly name: string;

  private readonly titles = new Map<string, string>();

  private readonly update: (data: View) => void;

  private selected: string;

  private bDisposed = false;

  public constructor(channel: Channel, current: Snapshot, selected: string, update: (data: View) => void) {

    this.channel = channel;
    this.binding = current.binding;
    this.name = current.project.name;
    this.selected = selected;
    this.update = update;
    this.panel = window.createWebviewPanel(
      'chatmanager.workspace', 'ChatManager · 连接中', ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true },
    );
    this.panel.onDidDispose(this.markClosed.bind(this));
    this.panel.webview.onDidReceiveMessage(this.receive.bind(this));
    this.panel.webview.html = editorHtml();
  }

  public get disposed() {

    return this.bDisposed;
  }

  public focus(topic: string) {

    this.selected = topic;
    this.panel.reveal();

    const [requirement, session = ''] = topic.split('/');
    void this.panel.webview.postMessage({ requirement, session });
  }

  public close() {

    if (this.bDisposed) {
      return;
    }

    this.panel.dispose();
  }

  private markClosed() {

    this.bDisposed = true;
  }

  private async receive(raw: unknown) {

    const parsed = request.safeParse(raw);

    if (parsed.success) {
      const { request: id, input } = parsed.data;
      const response: Envelope = { request: id };

      try {
        const data = await this.operation(input);
        this.update(data);

        if (data.current) {
          for (const book of data.current.library.records) {
            this.titles.set(book.id, book.name);

            for (const item of book.sessions) {
              this.titles.set(item.id, item.name);
            }
          }

          for (const entry of data.current.entries) {
            if (entry.kind === 'create') {
              if (!this.titles.has(entry.id)) {
                this.titles.set(entry.id, entry.text);
              }
            }
          }
        }

        response.data = data;
      } catch (error) {
        response.error = errorText(error);
      }

      if (!this.bDisposed) {
        await this.panel.webview.postMessage(response);
      }
    } else {
      const ready = rendered.safeParse(raw);

      if (ready.success) {
        if (ready.data.rendered === this.binding) {
          const active = this.titles.get(ready.data.topic);
          const suffix = active ? ` · ${active}` : '';
          this.panel.title = `ChatManager · ${this.name}${suffix}`;
        }
      }
    }
  }

  private async operation(input: Record<string, unknown>) {

    let view: View;

    if (input.op === 'init') {
      if (this.selected) {
        const [requirement, session = ''] = this.selected.split('/');
        view = await this.channel.request({ op: 'focus', binding: this.binding, requirement, session });
      } else {
        view = await this.channel.request({ op: 'read', binding: this.binding });
      }
    } else {
      const command = parseDesktopCommand(input);

      if (command.binding !== this.binding) {
        throw new Error('已切换工作区，请重新打开面板。');
      }

      if (command.op === 'buffers') {
        throw new Error('未保存的文件由 VS Code 宿主同步。');
      }

      if (command.op === 'leave') {
        throw new Error('请在编辑器中切换工作区。');
      }

      view = await this.channel.request(command);
    }

    return view;
  }
}
