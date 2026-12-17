import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../database/store';
import { CodexRpc } from '../codex-client/rpc';
import { isOrdinary } from './files';
import { NativePages } from './pages';
import { nativeRow, object, string, validId, type RecordData } from './record';
import type { NativeSession } from '../protocol/types';

const allowedFields = [
  'id', 'title', 'name', 'source', 'originator', 'cwd', 'archived', 'model', 'parent_thread_id',
  'created_at', 'created_at_ms', 'updated_at', 'updated_at_ms', 'git_branch', 'git_origin_url', 'worktree_path',
];
const kinds = ['cli', 'vscode', 'exec', 'appServer', 'subAgent', 'subAgentReview', 'subAgentCompact',
  'subAgentThreadSpawn', 'subAgentOther', 'unknown'];

function decodeSource(value: unknown) {

  let result = value;

  if (typeof value === 'string') {
    if (value.startsWith('{')) {
      try {
        result = JSON.parse(value);
      } catch {
        result = '';
      }
    }
  }

  return result;
}

export class MetadataReader {
  public unavailable = 0;

  private readonly home: string;

  private readonly store: Store;

  public constructor(home: string, store: Store) {

    this.home = home;
    this.store = store;
  }

  public async listNative(binary: string) {

    const client = new CodexRpc(binary, this.home, this.home);
    const rows: NativeSession[] = [];
    const paged: NativeSession[] = [];
    const pages = new NativePages(this.store);
    this.unavailable = 0;

    try {
      await client.initialize();

      for (const bArchived of [false, true]) {
        const cursors = new Set<string>();
        let cursor = '';

        do {
          cursors.add(cursor);
          const page = await client.request('thread/list', {
            archived: bArchived, cursor: cursor || null, limit: 100, modelProviders: [],
            sourceKinds: kinds, useStateDbOnly: true,
          }, 8000);

          for (const data of page.data as RecordData[]) {
            const row = nativeRow(data, bArchived);

            if (validId(row.id)) {
              rows.push(row);
              this.updateActivity(row.id, object(data.status));

              if (!data.path) {
                if (pages.needsHistory(row)) {
                  paged.push(row);
                }
              }
            }
          }

          cursor = string(page.nextCursor);
        } while (cursor && !cursors.has(cursor));
      }

      this.store.transaction(this.save.bind(this, rows, 'App Server'));

      for (const row of paged) {
        try {
          await pages.index(client, row);
        } catch {
          this.unavailable += 1;
        }
      }
    } finally {
      await client.close();
    }

    return rows;
  }

  public names() {

    const file = join(this.home, 'session_index.jsonl');
    const names = new Map<string, NativeSession>();
    let errors = 0;

    if (isOrdinary(file)) {
      const input = readFileSync(file, 'utf8');
      const lines = input.slice(0, input.lastIndexOf('\n') + 1).split('\n');

      for (const line of lines) {
        if (!line.trim()) {
          continue;
        }

        try {
          const data = object(JSON.parse(line));
          const row = nativeRow({ id: data.id, thread_name: data.thread_name }, false);

          if (validId(row.id)) {
            names.set(row.id, row);
          }
        } catch {
          errors += 1;
        }
      }

      this.store.transaction(this.save.bind(this, [...names.values()], '名称索引'));
    }

    return { count: names.size, errors };
  }

  public sqlite() {

    const candidates: string[] = [];

    for (const name of readdirSync(this.home)) {
      if (/^state(?:_\d+)?\.sqlite$/.test(name)) {
        const path = join(this.home, name);

        if (isOrdinary(path)) {
          candidates.push(path);
        }
      }
    }

    const rows: NativeSession[] = [];
    let failed = 0;

    for (const path of candidates.sort(compareVersion)) {
      try {
        rows.push(...this.readTables(path));
        break;
      } catch {
        failed += 1;
      }
    }

    this.store.transaction(this.save.bind(this, rows, '元数据'));
    return { count: rows.length, failed };
  }

  private updateActivity(id: string, status: RecordData) {

    let runtime = 'unknown';

    if (status.type === 'active') {
      runtime = 'running';
      const flags = Array.isArray(status.activeFlags) ? status.activeFlags : [];

      if (flags.includes('waitingOnApproval')) {
        runtime = 'approval';
      } else if (flags.includes('waitingOnUserInput')) {
        runtime = 'input';
      }
    } else if (status.type === 'idle') {
      runtime = 'idle';
    } else if (status.type === 'systemError') {
      runtime = 'error';
    }

    if (runtime !== 'unknown') {
      this.store.sql(`INSERT INTO activity(id,runtime,confirmed) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET runtime=excluded.runtime,confirmed=excluded.confirmed WHERE owner=''`)
        .run(id, runtime, Date.now());
    }
  }

  private readTables(path: string) {

    const db = new DatabaseSync(path, { readOnly: true });
    const rows: NativeSession[] = [];

    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000;');
      const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='threads'").get();

      if (!table) {
        throw new Error('未知格式');
      }

      const fields: string[] = [];

      for (const column of db.prepare('PRAGMA table_info(threads)').all()) {
        const name = String(column.name);

        if (allowedFields.includes(name)) {
          fields.push(name);
        }
      }

      if (!fields.includes('id')) {
        throw new Error('未知字段');
      }

      for (const item of db.prepare('SELECT ' + fields.join(',') + ' FROM threads').iterate()) {
        const row = nativeRow({ ...item, source: decodeSource(item.source) }, Boolean(item.archived));

        if (validId(row.id)) {
          rows.push(row);
        }
      }
    } finally {
      db.close();
    }

    return rows;
  }

  private save(rows: NativeSession[], source: string) {

    for (const row of rows) {
      this.store.upsert(row, source);
    }
  }
}

function compareVersion(left: string, right: string) {

  return right.localeCompare(left, 'en', { numeric: true });
}
