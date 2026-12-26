import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, normalize } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Edit, type Entry, type Project, idSchema } from '../../../packages/chatmanager/protocol';
import { LibraryStore } from './library';
import { prepareStorage } from './storage';
import { checkWorkspaceData } from './files';

function localDirectory(path: string) {

  if (!isAbsolute(path)) {
    throw new Error('请填写本机目录的完整路径。');
  }

  if (/^[\\/]{2}/.test(path)) {
    throw new Error('仅支持本机项目目录。');
  }

  if (process.platform === 'win32') {
    if (!/^[a-z]:[\\/]/i.test(path)) {
      throw new Error('请填写带有盘符的本机完整路径。');
    }
  }

  const real = realpathSync.native(normalize(path));

  if (/^[\\/]{2}/.test(real)) {
    throw new Error('目录指向网络位置，无法连接。');
  }

  const stats = statSync(real, { bigint: true });

  if (!stats.isDirectory()) {
    throw new Error('请选择一个已存在的文件夹。');
  }

  return { path: real, identity: [stats.dev, stats.ino].join('-') };
}

function projectInfo(row: Record<string, unknown>): Project {

  const path = String(row.path);
  return { path, name: basename(path) || path, id: String(row.id), bApproved: row.approved === 1 };
}

function checkLocation(row: Record<string, unknown>) {

  const directory = localDirectory(String(row.path));

  if (directory.path !== row.path || directory.identity !== row.identity) {
    throw new Error('项目路径已变化，请重新选择。');
  }
}

function toEntry(row: Record<string, unknown>): Entry {

  return {
    id: String(row.id), topic: String(row.topic), kind: String(row.kind), text: String(row.text),
    target: String(row.target), result: String(row.result), author: String(row.author),
    time: Number(row.time), revision: Number(row.revision),
  };
}

function content(edit: Edit) {

  const value = edit.text ?? '';

  if (edit.op === 'create') {
    if (!value || value.length > 70) {
      throw new Error('需求名称需要 1 到 70 个字符。');
    }
  } else if (edit.op === 'message') {
    if (!value) {
      throw new Error('请填写测试消息。');
    }
  }

  return value;
}

export class WorkspaceStore {
  public readonly library: LibraryStore;

  private readonly db: DatabaseSync;

  private readonly directory: string;

  public constructor(directory: string) {

    this.directory = directory;
    this.db = new DatabaseSync(join(directory, 'workspace.sqlite'));

    try {
      this.openWorkspace(directory);
      this.library = new LibraryStore(this.db);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  public open(path: string, bApprove: boolean) {

    const directory = localDirectory(path);
    checkWorkspaceData(directory.path, this.directory);
    const row = this.db.prepare('SELECT * FROM projects WHERE path=?').get(directory.path);
    const approved = bApprove ? 1 : 0;
    let project: Project;

    if (row) {
      if (row.identity !== directory.identity) {
        throw new Error('目录已被替换，请检查项目身份。');
      }

      project = projectInfo(row);

      if (bApprove && !project.bApproved) {
        this.db.prepare('UPDATE projects SET approved=1 WHERE id=?').run(project.id);
        project.bApproved = true;
      }
    } else {
      const id = randomUUID();
      this.db.prepare('INSERT INTO projects(id,path,identity,approved) VALUES(?,?,?,?)')
        .run(id, directory.path, directory.identity, approved);
      project = projectInfo({ id, path: directory.path, approved });
    }

    return project;
  }

  public approved(id: string) {

    const row = this.db.prepare('SELECT * FROM projects WHERE id=? AND approved=1').get(id);

    if (!row) {
      throw new Error('请先在桌面面板中确认该目录。');
    }

    checkLocation(row);
    checkWorkspaceData(String(row.path), this.directory);
    return projectInfo(row);
  }

  public resolveProject(id: string) {

    const row = this.db.prepare('SELECT * FROM projects WHERE id=?').get(id);

    if (!row) {
      throw new Error('项目不可用。');
    }

    checkLocation(row);
    checkWorkspaceData(String(row.path), this.directory);
    return projectInfo(row);
  }

  public checkProject(id: string) {

    this.resolveProject(id);
  }

  public catalog(active: Set<string>) {

    const result: Project[] = [];

    for (const row of this.db.prepare('SELECT * FROM projects ORDER BY path').all()) {
      const project = projectInfo(row);

      if (project.bApproved || active.has(project.id)) {
        result.push(project);
      }
    }

    return result;
  }

  public transition(id: string, text: string) {

    this.db.prepare('UPDATE projects SET lastChange=? WHERE id=?').run(text, id);
  }

  public read(id: string) {

    const project = this.db.prepare('SELECT lastChange FROM projects WHERE id=?').get(id);
    const entries = this.db.prepare(`
      SELECT id,topic,kind,text,target,result,author,time,revision FROM events WHERE project=? ORDER BY revision
    `).all(id).map(toEntry);

    if (!project) {
      throw new Error('项目不可用。');
    }

    return { entries, lastChange: String(project.lastChange), revision: entries.length };
  }

  public record(project: string, author: string, edit: Edit) {

    const fingerprint = JSON.stringify([author, edit.op, edit.topic, edit.text, edit.target, edit.result]);
    const prior = this.db.prepare('SELECT fingerprint FROM events WHERE project=? AND id=?').get(project, edit.id);

    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        throw new Error('同一请求编号不能用于另一项操作。');
      }
    } else {
      this.append(project, author, edit, fingerprint);
    }

    return edit.id;
  }

  public close() {

    this.db.close();
  }

  private openWorkspace(directory: string) {

    // 本机只读检查可能暂时占用提交锁。为短暂冲突留出重试时间，仍早于客户端请求超时。
    this.db.exec('PRAGMA busy_timeout=1500');
    const schema = this.db.prepare('PRAGMA user_version').get();

    if (!schema) {
      throw new Error('本机数据版本不可用。');
    }

    this.db.exec('PRAGMA foreign_keys=ON');

    if (schema.user_version === 0) {
      this.createProjectTables();
    }

    prepareStorage(this.db, directory, Number(schema.user_version));
  }

  private createProjectTables() {

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, identity TEXT NOT NULL,
        approved INTEGER NOT NULL, lastChange TEXT NOT NULL DEFAULT ''
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        project TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
        topic TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, target TEXT NOT NULL,
        result TEXT NOT NULL, author TEXT NOT NULL, time INTEGER NOT NULL,
        revision INTEGER NOT NULL, fingerprint TEXT NOT NULL,
        PRIMARY KEY(project, id), UNIQUE(project, revision)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS one_decision ON events(project, target) WHERE kind='decide';
    `);
  }

  private append(project: string, author: string, edit: Edit, fingerprint: string) {

    let topic = edit.id;

    if (edit.op !== 'create') {
      topic = idSchema.parse(edit.topic);
      this.checkTopic(project, topic);
    }

    const text = content(edit);
    let target = '';
    let result = '';

    if (edit.op === 'decide') {
      target = idSchema.parse(edit.target);
      result = edit.result ?? '';
      this.checkDecision(project, topic, target, result);
    }

    const row = this.db.prepare('SELECT COUNT(*) AS total FROM events WHERE project=?').get(project);

    if (!row) {
      throw new Error('无法读取项目版本。');
    }

    const revision = Number(row.total) + 1;

    if (revision > 500) {
      throw new Error('本项目已达首轮联调的 500 条记录上限，请换用测试项目。');
    }

    // 后台是唯一写入者。一次追加同时记录业务结果、版本与重试回执。
    this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(project, edit.id, topic, edit.op, text, target, result, author, Date.now(), revision, fingerprint);
  }

  private checkTopic(project: string, topic: string) {

    const row = this.db.prepare("SELECT 1 FROM events WHERE project=? AND id=? AND kind='create'").get(project, topic);

    if (!row) {
      throw new Error('会话不属于当前项目。');
    }
  }

  private checkDecision(project: string, topic: string, target: string, result: string) {

    if (!result) {
      throw new Error('请选择确认或取消。');
    }

    const row = this.db.prepare(`
      SELECT 1 FROM events WHERE project=? AND topic=? AND id=? AND kind IN ('review','scope')
    `).get(project, topic, target);

    if (!row) {
      throw new Error('此确认请求不属于当前会话。');
    }

    const prior = this.db.prepare("SELECT result FROM events WHERE project=? AND kind='decide' AND target=?")
      .get(project, target);

    if (prior) {
      throw new Error('这项请求已经处理，请查看最新结果。');
    }
  }
}
