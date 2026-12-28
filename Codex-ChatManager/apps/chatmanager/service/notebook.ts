import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  changeSchema, draftSchema, focusSchema, querySchema, scopeSchema, stateOf,
  type Change, type Focus, type Lookup, type Query, type Requirement,
} from '../../../packages/chatmanager/records';
import type { Project, View } from '../../../packages/chatmanager/protocol';
import { contextFor, digest, markdown, sharePreview } from './context';
import { SourcePicker } from './history';
import { checkFocus, type LibraryStore, type Receipt, type Interaction } from './library';
import { projectRequest } from '../../../packages/chatmanager/project';
import { ProjectPanel } from './project-panel';
import type { ProjectRuns } from './project-runs';

interface Excerpt {
  file: string;

  line: string;

  text: string;
}

function focus(requirement: string, session: string): Focus {

  return { requirement, session, cursor: randomUUID() };
}

function exportFile(text: string) {

  const directory = process.env.CHATMANAGER_EXPORT_HOME || join(homedir(), 'Downloads');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'ChatManager-' + randomUUID() + '.md');
  writeFileSync(path, text, { flag: 'wx', encoding: 'utf8', mode: 0o600 });
  return path;
}

// 仅由已验证的连接创建。切换项目时连同选文、预览和读取范围一起丢弃。
export class Notebook {
  private readonly bStandalone: boolean;

  private readonly project: string;

  private readonly store: LibraryStore;

  private readonly picker: SourcePicker;

  private readonly interaction: Interaction;

  private readonly panel: ProjectPanel;

  private current = focus('', '');

  private preview = '';

  private fingerprint = '';

  private excerpt: Excerpt = { file: '', line: '', text: '' };

  public constructor(store: LibraryStore, project: Project, interaction: Interaction, runs: ProjectRuns) {

    this.store = store;
    this.interaction = interaction;
    this.project = project.id;
    this.bStandalone = project.bStandalone;
    this.picker = new SourcePicker(project.path);
    this.panel = new ProjectPanel(project, runs);
  }

  public close() {

    this.panel.clear();
  }

  public snapshot() {

    const result = this.store.snapshot(this.project, this.current);

    if (result.book) {
      const state = stateOf(result.book, this.current.session);

      if (state === 'trash') {
        this.select('', '');
        result.focus = this.current;
        result.book = undefined;
        result.draft = { version: 0, text: '' };
      }
    }

    return result;
  }

  public handle(input: Record<string, unknown>, host: string, view: View) {

    if (this.bStandalone) {
      if (input.op === 'project' || input.action === 'import') {
        throw new Error('独立项目没有关联本地目录。');
      }

      if (['history', 'transcript', 'excerpt'].includes(String(input.kind))) {
        throw new Error('关联本地目录后才能导入本机会话。');
      }
    }

    if (input.op === 'focus') {
      const { requirement, session } = focusSchema.parse(input);

      if (requirement) {
        checkFocus(this.store.load(this.project, requirement), session);
      } else if (session) {
        throw new Error('请选择需求。');
      }

      this.select(requirement, session);
    } else if (input.op === 'draft') {
      const command = draftSchema.parse(input);
      this.store.save(this.project, command, host);
      view.receipt = command.id;
    } else if (input.op === 'change') {
      const command = changeSchema.parse(input);
      this.change(command, host);
      view.receipt = command.id;
    } else if (input.op === 'project') {
      const request = projectRequest.parse(input);
      const book = this.checkedBook(request.cursor);
      view.lookup = { project: this.panel.request(book, this.current, request, host) };
    } else if (input.op === 'context') {
      const request = scopeSchema.parse(input);
      const book = this.checkedBook(request.cursor);
      view.lookup = { hits: contextFor(book, this.current.session, request) };
    } else {
      const request = querySchema.parse(input);
      view.lookup = this.query(this.checkedBook(request.cursor), request);
    }
  }

  private select(requirement: string, session: string) {

    this.panel.clear();
    this.current = focus(requirement, session);
    this.clearPreview();
  }

  private clearPreview() {

    this.preview = '';
    this.fingerprint = '';
    this.excerpt = { file: '', line: '', text: '' };
  }

  private checkedBook(cursor: string) {

    if (cursor !== this.current.cursor) {
      throw new Error('会话范围已变更，请重新打开。');
    }

    const book = this.store.load(this.project, this.current.requirement);
    checkFocus(book, this.current.session);
    return book;
  }

  private change(command: Change, author: string) {

    const { binding, ...body } = command;
    const fingerprint = digest([author, body]);
    const prior = this.store.previous(this.project, command.id, fingerprint);

    if (!prior) {
      let origin;
      let operation = command;

      if (command.action === 'publish' || command.action === 'import') {
        this.checkPreview(command.token);

        if (command.requirement !== this.current.requirement || command.session !== this.current.session) {
          throw new Error('来源会话已变化，请重新预览。');
        }

        if (command.action === 'import') {
          const { file, line, text } = this.excerpt;
          const data = this.picker.excerpt(file, line, text);
          this.checkContent(data.token);
          origin = { text, source: data.title };
        } else {
          operation = { ...command, token: this.fingerprint };
        }
      }

      const result = this.store.change(this.project, operation, author, fingerprint, origin, this.interaction);
      this.afterChange(command, result);
    }
  }

  private afterChange(command: Change, result: Receipt) {

    this.clearPreview();

    if (['new', 'session', 'import', 'confirm', 'fork', 'restore'].includes(command.action)) {
      this.select(result.book, result.session);
    } else if (command.action === 'trash' || command.action === 'archive') {
      if (command.requirement === this.current.requirement) {
        if (command.session) {
          this.select(result.book, '');
        } else {
          this.select('', '');
        }
      }
    }
  }

  private checkPreview(token: string) {

    if (!token || token !== this.preview) {
      throw new Error('预览已失效，请重新核对。');
    }
  }

  private checkContent(fingerprint: string) {

    if (fingerprint !== this.fingerprint) {
      throw new Error('预览内容已变化，请重新核对。');
    }
  }

  private query(book: Requirement, request: Query): Lookup {

    const { kind, text, offset, target, token } = request;
    let result: Lookup;

    if (kind === 'dismiss') {
      if (token === this.preview) {
        this.clearPreview();
      }

      result = {};
    } else if (kind === 'search') {
      result = { hits: this.store.search(this.project, book, text) };
    } else if (kind === 'evidence') {
      result = { evidence: this.store.evidence(this.project, book.id, target) };
    } else if (kind === 'history') {
      result = this.picker.list(offset);
    } else if (kind === 'transcript') {
      result = this.picker.transcript(target, offset);
    } else if (kind === 'excerpt') {
      const preview = this.picker.excerpt(token, target, text);
      this.excerpt = { file: token, line: target, text: preview.text };
      result = { preview };
    } else if (kind === 'preview') {
      result = { preview: sharePreview(book, this.current.session, target) };
    } else {
      const content = markdown(book);
      const code = digest([book.id, book.version, content]);

      if (kind === 'exportPreview') {
        result = { preview: { title: '导出 Markdown', text: content, token: code, names: [] } };
      } else {
        this.checkPreview(token);
        this.checkContent(code);
        result = { path: exportFile(content) };
        this.clearPreview();
      }
    }

    if (result.preview) {
      this.fingerprint = result.preview.token;
      this.preview = randomUUID();
      result.preview.token = this.preview;
    }

    return result;
  }
}
