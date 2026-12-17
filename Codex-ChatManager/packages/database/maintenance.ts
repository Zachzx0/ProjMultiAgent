import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type SQLInputValue } from 'node:sqlite';
import { z } from 'zod';
import { HubFailure, Store } from './store';
import { canMove } from '../workflow';
import type { History } from '../protocol/types';
import { SCHEMA } from './schema';

const fields: Record<string, string> = {
  session_metadata: 'id,alias,pinned,note,archive',
  session_workflows: 'id,phase,iteration,version,changed',
  session_state_history: 'requestId,id,previous,phase,iteration,version,changed,actor,reason',
  projects: 'name', project_roots: 'name,root', workspaces: 'name', workspace_roots: 'name,root',
  session_read_states: 'id,cursor', session_drafts: 'id,text',
  tags: 'name', session_tags: 'id,name', saved_filters: 'name,query',
};

type Records = Record<string, Record<string, SQLInputValue>[]>;
const schema = z.strictObject({
  version: z.literal(1), source: z.string(), time: z.int(), digest: z.string(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.union([z.string(), z.int()])))),
});

function digest(tables: Records) {

  return createHash('sha256').update(JSON.stringify(tables)).digest('hex');
}

export class Maintenance {
  private readonly store: Store;

  private readonly directory: string;

  public constructor(store: Store, base: string) {

    this.store = store;
    this.directory = join(base, store.source, 'backups');
  }

  public backup() {

    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const tables = this.store.transaction(this.capture.bind(this));
    const time = Date.now();
    const data = { version: 1, source: this.store.source, time, digest: digest(tables), tables };
    const name = 'hub-' + time + '-' + randomUUID() + '.json';
    const path = join(this.directory, name);
    writeFileSync(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    return { name, path };
  }

  public restore(name: string) {

    if (!/^hub-\d+-[0-9a-f-]{36}\.json$/.test(name)) {
      throw new HubFailure('请提供当前数据源的备份文件名');
    }

    const path = join(this.directory, basename(name));

    if (!lstatSync(path).isFile()) {
      throw new HubFailure('备份必须是普通文件');
    }

    const data = schema.parse(JSON.parse(readFileSync(path, 'utf8')));

    if (data.source !== this.store.source) {
      throw new HubFailure('备份属于其他数据源');
    }

    if (digest(data.tables) !== data.digest) {
      throw new HubFailure('备份内容校验失败');
    }

    this.requireIdle();
    const before = this.backup();
    this.store.transaction(this.restoreRows.bind(this, data.tables));
    return { restored: name, rollback: before.name };
  }

  public repair() {

    this.requireIdle();
    const before = this.backup();
    this.store.transaction(this.rebuild.bind(this));
    return { rebuilt: true, backup: before.name };
  }

  public verify() {

    const result = this.store.get<{ quick_check: string }>('PRAGMA quick_check');

    if (result.quick_check !== 'ok') {
      throw new HubFailure('Hub 数据库检查失败，请从已验证的备份恢复');
    }

    this.store.db.exec("INSERT INTO message_fts(message_fts, rank) VALUES('integrity-check',1)");
    this.verifyHistory();
    return { ok: true, version: 2 };
  }

  private requireIdle() {

    const running = this.store.get("SELECT 1 FROM hub_threads WHERE owner<>'' AND heartbeat>?", Date.now() - 45000);

    if (running) {
      throw new HubFailure('请先关闭当前 Hub 执行服务，避免恢复过程中产生新的提交');
    }
  }

  private capture() {

    const tables: Records = {};

    for (const [name, columns] of Object.entries(fields)) {
      tables[name] = this.store.all('SELECT ' + columns + ' FROM ' + name);
    }

    return tables;
  }

  private restoreRows(tables: Records) {

    for (const [table, columns] of Object.entries(fields)) {
      const keys = columns.split(',');
      const marks = keys.map(placeholder).join(',');
      this.store.db.exec('DELETE FROM ' + table);
      const sql = this.store.sql('INSERT INTO ' + table + '(' + columns + ') VALUES (' + marks + ')');

      for (const row of tables[table]) {
        const values = [];

        for (const key of keys) {
          values.push(row[key]);
        }

        sql.run(...values);
      }
    }

    this.store.db.exec('DELETE FROM receipts');
    this.verifyHistory();
  }

  private verifyHistory() {

    const current = new Map<string, History>();

    for (const item of this.store.all<History>('SELECT * FROM session_state_history ORDER BY id,version')) {
      const last = current.get(item.id);
      const previous = last ? last.phase : '';
      const expected = last ? last.version + 1 : 1;
      let iteration = last ? last.iteration : 1;

      if (previous === 'Completed') {
        if (item.phase === 'Planning') {
          iteration += 1;
        }
      }

      const signature = [item.previous, item.version, item.iteration];

      if (JSON.stringify(signature) !== JSON.stringify([previous, expected, iteration])) {
        throw new HubFailure('状态历史不连续，恢复已撤销');
      }

      if (!canMove(previous, item.phase)) {
        throw new HubFailure('备份中存在非法任务阶段');
      }

      current.set(item.id, item);
    }

    const { count } = this.store.get<{ count: number }>('SELECT count(*) count FROM session_workflows');

    if (count !== current.size) {
      throw new HubFailure('备份的状态数量与历史不一致');
    }

    for (const row of current.values()) {
      const expected = { id: row.id, phase: row.phase, iteration: row.iteration, version: row.version, changed: row.changed };

      if (JSON.stringify(this.store.workflow(row.id)) !== JSON.stringify(expected)) {
        throw new HubFailure('当前阶段与历史不一致');
      }
    }
  }

  private rebuild() {

    this.store.db.exec('DROP TRIGGER IF EXISTS add_search; DROP TRIGGER IF EXISTS del_search; DROP TABLE IF EXISTS message_fts;');
    this.store.db.exec(SCHEMA);
    this.store.db.exec("INSERT INTO message_fts(message_fts) VALUES('rebuild')");
    this.verify();
  }
}

function placeholder() {

  return '?';
}
