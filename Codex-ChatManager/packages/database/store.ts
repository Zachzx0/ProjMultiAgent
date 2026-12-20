import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { canonical, projectName } from '../session-reader/paths';
import type { Entry, NativeSession } from '../protocol/types';
import { type Change, type Workflow, advance } from '../workflow';
import { SCHEMA } from './schema';

export class HubFailure extends Error {
  public readonly code: string;

  public readonly current: unknown;

  public constructor(message: string, code = 'invalid', current: unknown = null) {

    super(message);
    this.code = code;
    this.current = current;
  }
}

export class Store {
  public readonly db: DatabaseSync;

  public readonly source: string;

  private readonly statements = new Map<string, StatementSync>();

  public constructor(file: string, source: string) {

    if (file !== ':memory:') {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    }

    this.source = source;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA busy_timeout=5000;');
    this.db.function('hub_basename', { deterministic: true }, databaseBasename);
    this.db.exec(`
      CREATE TEMP TABLE desktop_roots(root TEXT PRIMARY KEY, folder TEXT NOT NULL);
      CREATE TEMP TABLE desktop_threads(id TEXT PRIMARY KEY, folder TEXT NOT NULL);
      CREATE TEMP VIEW main_roots AS
        SELECT root, name AS label, 1 AS priority FROM workspace_roots
          WHERE name NOT GLOB 'VS Code · * · ??????' GROUP BY root HAVING count(*)=1
        UNION ALL SELECT root, name, 2 FROM project_roots
        UNION ALL SELECT root, folder, 3 FROM desktop_roots
        UNION ALL SELECT DISTINCT wr.root, coalesce(
          (SELECT s.cwd FROM sessions s WHERE s.normalized=wr.root ORDER BY s.rowid LIMIT 1),
          CASE WHEN wr.root GLOB '[a-z]:*' THEN replace(upper(substr(wr.root,1,1)) || substr(wr.root,2), '/', char(92))
               ELSE wr.root END), 4 FROM workspace_roots wr;
    `);
    const version = this.db.prepare('PRAGMA user_version').get();

    if (version) {
      if (Number(version.user_version) > 2) {
        this.db.close();
        throw new HubFailure('数据库来自更新版本，已停止打开以保护数据');
      }
    }

    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
    this.db.exec('BEGIN IMMEDIATE;' + SCHEMA + 'COMMIT;');
    const identity = this.get<{ source: string }>('SELECT source FROM hub_identity');

    if (identity) {
      if (identity.source !== source) {
        this.db.close();
        throw new HubFailure('数据源与本机 Hub 数据库不匹配');
      }
    } else {
      this.sql('INSERT OR IGNORE INTO hub_identity VALUES(?)').run(source);
    }
  }

  public close() {

    this.db.close();
  }

  public sql(text: string): StatementSync {

    let statement = this.statements.get(text);

    if (!statement) {
      statement = this.db.prepare(text);

      if (this.statements.size > 180) {
        this.statements.clear();
      }

      this.statements.set(text, statement);
    }

    return statement;
  }

  public get<T>(sql: string, ...values: SQLInputValue[]): T {

    return this.sql(sql).get(...values) as T;
  }

  public all<T>(sql: string, ...values: SQLInputValue[]): T[] {

    return this.sql(sql).all(...values) as T[];
  }

  public transaction<T>(action: () => T): T {

    this.db.exec('BEGIN IMMEDIATE');
    let result: T;

    try {
      result = action();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    return result;
  }

  public requireSession(id: string) {

    if (!this.get('SELECT 1 FROM sessions WHERE id=? AND available=1', id)) {
      throw new HubFailure('会话已移动或尚未收录，请刷新列表', 'not_found');
    }
  }

  public upsert(row: NativeSession, channel: string) {

    this.sql(`INSERT INTO sessions(id,dataSource,title,cwd,normalized,source,origin,model,branch,repo,worktree,parent,
      created,updated,nativeArchived,path,sources) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        available=1, title=coalesce(nullif(excluded.title,''),sessions.title),
        cwd=coalesce(nullif(excluded.cwd,''),sessions.cwd), normalized=coalesce(nullif(excluded.normalized,''),sessions.normalized),
        source=CASE WHEN sessions.source='Codex Hub' THEN sessions.source ELSE coalesce(nullif(excluded.source,''),sessions.source) END,
        origin=coalesce(nullif(excluded.origin,''),sessions.origin),
        model=coalesce(nullif(excluded.model,''),sessions.model),branch=coalesce(nullif(excluded.branch,''),sessions.branch),
        repo=coalesce(nullif(excluded.repo,''),sessions.repo),worktree=coalesce(nullif(excluded.worktree,''),sessions.worktree),
        parent=coalesce(nullif(excluded.parent,''),sessions.parent),
        created=coalesce(nullif(excluded.created,0),sessions.created),updated=max(sessions.updated,excluded.updated),
        nativeArchived=CASE WHEN excluded.sources='名称索引' THEN sessions.nativeArchived ELSE excluded.nativeArchived END,
        path=coalesce(nullif(excluded.path,''),sessions.path),
        sources=CASE WHEN instr(sessions.sources,excluded.sources)>0 THEN sessions.sources
          ELSE sessions.sources||'、'||excluded.sources END`).run(
      row.id, this.source, row.title, row.cwd, canonical(row.cwd), row.source, row.origin, row.model,
      row.branch, row.repo, row.worktree, row.parent, row.created, row.updated, Number(row.bArchived), row.path, channel,
    );
  }

  public append(id: string, entry: Entry) {

    this.sql('INSERT OR IGNORE INTO message_index(id,seq,time,role,text) VALUES(?,?,?,?,?)')
      .run(id, entry.seq, entry.time, entry.role, entry.text);
  }

  public refreshSummary(id: string) {

    const latest = this.get<Entry>(`SELECT seq,time,role,substr(text,1,240) text FROM message_index
      WHERE id=? AND role IN ('user','assistant') ORDER BY time DESC,seq DESC LIMIT 1`, id);
    const first = this.get<Entry>("SELECT substr(text,1,90) text FROM message_index WHERE id=? AND role='user' ORDER BY seq LIMIT 1", id);
    const title = first ? first.text.trim().split('\n')[0] : '';
    const lastAt = latest ? latest.time : 0;
    const summary = latest ? latest.text : '';

    this.sql(`UPDATE sessions SET title=coalesce(nullif(title,''),?),lastAt=?,summary=?,updated=max(updated,?) WHERE id=?`)
      .run(title, lastAt, summary, lastAt, id);
  }

  public workflow(id: string): Workflow {

    return this.get<Workflow>('SELECT * FROM session_workflows WHERE id=?', id)
      ?? { id, phase: '', iteration: 0, version: 0, changed: 0 };
  }

  public transition(input: Change, actor: string) {

    return this.transaction(this.writePhase.bind(this, input, actor));
  }

  public initialize(ids: string[], phase: string, requestId: string, actor: string) {

    return this.transaction(this.writeInitial.bind(this, ids, phase, requestId, actor));
  }

  public newThread(row: NativeSession, owner: string) {

    return this.transaction(this.createThread.bind(this, row, owner));
  }

  public assignRoots(kind: string, name: string, roots: string[]) {

    const bProject = kind === 'project';
    const group = bProject ? 'projects' : 'workspaces';
    const table = bProject ? 'project_roots' : 'workspace_roots';
    this.sql('DELETE FROM ' + table + ' WHERE name=?').run(name);

    if (roots.length) {
      this.sql('INSERT OR IGNORE INTO ' + group + '(name) VALUES(?)').run(name);

      for (const root of roots) {
        this.sql('INSERT OR IGNORE INTO ' + table + '(name,root) VALUES(?,?)').run(name, canonical(root));
      }
    } else {
      this.sql('DELETE FROM ' + group + ' WHERE name=?').run(name);
    }
  }

  public remember<T>(requestId: string, payload: unknown, operation: () => T): T {

    const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    return this.transaction(this.saveReceipt.bind(this, requestId, fingerprint, operation)) as T;
  }

  public clearCache() {

    this.transaction(this.forgetCache.bind(this));
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');
  }

  private forgetCache() {

    this.db.exec(`DELETE FROM session_drafts;
      DELETE FROM last_message;
      DELETE FROM indexed_pages;
      DELETE FROM message_index;
      INSERT INTO message_fts(message_fts) VALUES('rebuild');
      DELETE FROM sync_cursors;
      DELETE FROM sessions;
      DELETE FROM activity;
      DELETE FROM receipts;`);
  }

  private saveReceipt<T>(requestId: string, fingerprint: string, operation: () => T) {

    const previous = this.get<{ fingerprint: string; result: string }>('SELECT * FROM receipts WHERE requestId=?', requestId);
    let result: T;

    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new HubFailure('请求标识已用于其他操作', 'request_conflict');
      }

      result = JSON.parse(previous.result);
    } else {
      result = operation();
      this.sql('INSERT INTO receipts VALUES(?,?,?)').run(requestId, fingerprint, JSON.stringify(result));
    }

    return result;
  }

  private writeInitial(ids: string[], phase: string, requestId: string, actor: string) {

    const results: Workflow[] = [];

    for (const id of new Set(ids)) {
      const input = { id, phase, requestId: requestId + '/' + id, expectedVersion: 0, reason: '批量初始化' };
      results.push(this.writePhase(input, actor));
    }

    return results;
  }

  private createThread(row: NativeSession, owner: string) {

    this.upsert(row, 'Hub');
    this.sql('INSERT INTO hub_threads VALUES(?,?,?)').run(row.id, owner, Date.now());
    this.sql('INSERT OR REPLACE INTO session_metadata(id,alias) VALUES(?,?)').run(row.id, row.title);
    const input = { id: row.id, phase: 'Discussing', expectedVersion: 0, requestId: 'new/' + row.id, reason: '新建会话' };
    this.writePhase(input, 'Hub');
  }

  private writePhase(change: Change, actor: string): Workflow {

    const { id, phase, requestId, expectedVersion, reason } = change;
    const previous = this.get<Workflow & { reason: string }>(
      'SELECT id,phase,iteration,version,changed,reason FROM session_state_history WHERE requestId=?', requestId,
    );
    let result: Workflow;

    if (previous) {
      const original = [previous.id, previous.phase, previous.version - 1, previous.reason];
      const submitted = [id, phase, expectedVersion, reason];

      if (JSON.stringify(original) !== JSON.stringify(submitted)) {
        throw new HubFailure('请求标识已用于其他变更', 'request_conflict');
      }

      result = { id, phase, iteration: previous.iteration, version: previous.version, changed: previous.changed };
    } else {
      this.requireSession(id);
      const current = this.workflow(id);

      if (current.version !== expectedVersion) {
        throw new HubFailure('其他窗口已经更新任务阶段，已读取最新状态', 'version_conflict', current);
      }

      try {
        result = advance(current, change, Date.now());
      } catch {
        throw new HubFailure('不允许的任务阶段变更', 'illegal_transition', current);
      }

      this.sql('INSERT OR REPLACE INTO session_workflows VALUES(?,?,?,?,?)')
        .run(id, phase, result.iteration, result.version, result.changed);
      this.sql('INSERT INTO session_state_history VALUES(?,?,?,?,?,?,?,?,?)')
        .run(requestId, id, current.phase, phase, result.iteration, result.version, result.changed, actor, reason);
    }

    return result;
  }
}

function databaseBasename(value: unknown) {

  return projectName(String(value));
}
