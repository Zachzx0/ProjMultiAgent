import { EventEmitter } from 'node:events';
import { ZodError } from 'zod';
import { Store, HubFailure } from '../../packages/database/store';
import { Queries } from '../../packages/database/query';
import { Organizer } from '../../packages/database/organize';
import { markdown } from '../../packages/database/export';
import { defaultQuery } from '../../packages/protocol/types';
import { toolSpecs, READ_TOOLS } from '../../packages/protocol/tools';
import { Synchronizer } from '../../packages/session-reader/sync';
import type { Options } from './options';
import { seedDemo } from './demo';

export function failure(error: unknown) {

  let result = { error: '无法完成操作，请检查数据目录和服务状态', code: 'internal', current: null as unknown };

  if (error instanceof HubFailure) {
    result = { error: error.message, code: error.code, current: error.current };
  } else if (error instanceof ZodError) {
    result = { error: '参数不正确，请检查输入和选中的会话', code: 'invalid', current: null };
  }

  return result;
}

export class Hub extends EventEmitter {
  public readonly store: Store;

  public readonly options: Options;

  public readonly sync: Synchronizer;

  private readonly organizer: Organizer;

  private readonly queries: Queries;

  private bStarted = false;

  public constructor(config: Options) {

    super();
    this.options = config;
    this.store = new Store(config.dbFile, config.source);
    this.sync = new Synchronizer(this.store, config.home, config.binary);
    this.queries = new Queries(this.store);
    this.organizer = new Organizer(this.store);

    if (config.bDemo) {
      seedDemo(this.store);
    }
  }

  public async start() {

    if (this.bStarted) {
      return;
    }

    if (!this.options.bDemo) {
      this.sync.start();
      await this.sync.rescan();
    }

    this.bStarted = true;
  }

  public async close() {

    await this.sync.stop();
    this.store.close();
    this.bStarted = false;
  }

  public async call(name: string, raw: unknown, actor = '网页'): Promise<unknown> {

    let result: unknown;

    if (READ_TOOLS.has(name) || name === 'hub_detail') {
      result = this.read(name, raw);
    } else if (name === 'set_session_status') {
      result = this.store.transition(toolSpecs.set_session_status.parse(raw), actor);
    } else if (name === 'hub_initialize') {
      const { ids, phase, requestId } = toolSpecs.hub_initialize.parse(raw);
      result = { changes: this.store.initialize(ids, phase, requestId, actor) };
    } else if (name === 'hub_draft') {
      const { id, text } = toolSpecs.hub_draft.parse(raw);
      result = this.organizer.draft(id, text);
    } else if (name === 'hub_sync') {
      toolSpecs.hub_sync.parse(raw);

      if (!this.options.bDemo) {
        if (this.bStarted) {
          await this.sync.rescan();
        } else {
          await this.start();
        }
      }

      result = { diagnostics: this.sync.diagnostics };
    } else if (name === 'hub_clear') {
      toolSpecs.hub_clear.parse(raw);
      await this.sync.stop();
      this.store.clearCache();
      this.bStarted = false;
      result = { cleared: true };
    } else {
      result = this.mutate(name, raw);
    }

    if (!READ_TOOLS.has(name)) {
      if (!['hub_detail', 'hub_draft'].includes(name)) {
        this.emit('change');
      }
    }

    return result;
  }

  private read(name: string, raw: unknown): unknown {

    let result: unknown;

    switch (name) {
      case 'list_sessions':
        result = { ...this.queries.list(toolSpecs.list_sessions.parse(raw)), bScanning: this.sync.bScanning };
        break;

      case 'search_sessions':
        result = { ...this.queries.list(toolSpecs.search_sessions.parse(raw)), bScanning: this.sync.bScanning };
        break;

      case 'get_running_sessions': {
        const page = toolSpecs.get_running_sessions.parse(raw);
        const facets = { runtime: ['running', 'approval', 'input'], archive: ['已归档', '未归档'], agent: ['主会话', '子会话'] };
        result = this.queries.list({ ...defaultQuery(), ...page, facets });
        break;
      }

      case 'get_session':
      case 'hub_detail': {
        const { id, before, anchor, after, limit } = toolSpecs.get_session.parse(raw);
        const data = this.queries.detail(id, before, anchor, after, limit);

        if (name === 'get_session') {
          data.draft = '';
        }

        result = data;
        break;
      }

      case 'get_status_history': {
        const { id } = toolSpecs.get_status_history.parse(raw);
        this.store.requireSession(id);
        result = { history: this.queries.history(id) };
        break;
      }

      case 'list_projects': {
        toolSpecs.list_projects.parse(raw);
        result = {
          ...this.queries.catalog(), diagnostics: this.sync.diagnostics,
          checkedFiles: this.sync.checkedFiles, totalFiles: this.sync.totalFiles,
          bDemo: this.options.bDemo, bScanning: this.sync.bScanning,
        };
        break;
      }

      case 'export_session': {
        const { id, offset, limit, bConfirmed } = toolSpecs.export_session.parse(raw);
        result = markdown(this.store, id, offset, limit, bConfirmed);
        break;
      }

      default:
        throw new HubFailure('此操作不可用');
    }

    return result;
  }

  private mutate(name: string, raw: unknown) {

    let operation: () => unknown;
    let key: string;

    switch (name) {
      case 'pin_session': {
        const { id, bPinned, requestId } = toolSpecs.pin_session.parse(raw);
        operation = this.organizer.pin.bind(this.organizer, id, bPinned);
        key = requestId;
        break;
      }

      case 'add_session_tag': {
        const { id, tag, requestId } = toolSpecs.add_session_tag.parse(raw);
        operation = this.organizer.addTag.bind(this.organizer, id, tag);
        key = requestId;
        break;
      }

      case 'hub_edit': {
        const patch = toolSpecs.hub_edit.parse(raw);
        operation = this.organizer.edit.bind(this.organizer, patch);
        key = patch.requestId;
        break;
      }

      case 'hub_roots': {
        const { kind, name: group, roots, requestId } = toolSpecs.hub_roots.parse(raw);
        operation = this.saveRoots.bind(this, kind, group, roots);
        key = requestId;
        break;
      }

      case 'hub_preset': {
        const { name: preset, query, bRemove, requestId } = toolSpecs.hub_preset.parse(raw);
        operation = this.organizer.preset.bind(this.organizer, preset, query, bRemove);
        key = requestId;
        break;
      }

      default:
        throw new HubFailure('此操作不可用');
    }

    return this.store.remember(key, [name, raw], operation);
  }

  private saveRoots(kind: string, group: string, roots: string[]) {

    this.store.assignRoots(kind, group, roots);
    return { name: group, roots };
  }
}
