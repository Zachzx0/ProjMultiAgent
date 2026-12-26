import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { type Requirement, type Session, type Summary, stateOf } from '../../../packages/chatmanager/records';
import { newBook, newSession } from './requirements';

const schemaVersion = 3;
const schema = `
  CREATE TABLE IF NOT EXISTS books(
    project TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
    summary TEXT NOT NULL, document TEXT NOT NULL,
    PRIMARY KEY(project,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS preferences(
    id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, profiles TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS appearance(
    id INTEGER PRIMARY KEY CHECK(id=1), theme TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS evidence(
    project TEXT NOT NULL, book TEXT NOT NULL, id TEXT NOT NULL, document TEXT NOT NULL,
    PRIMARY KEY(project,book,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS inputs(
    project TEXT NOT NULL, book TEXT NOT NULL, session TEXT NOT NULL,
    version INTEGER NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY(project,book,session), FOREIGN KEY(project,book) REFERENCES books(project,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS updates(
    project TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, digest TEXT NOT NULL,
    book TEXT NOT NULL, session TEXT NOT NULL, revision INTEGER NOT NULL, time INTEGER NOT NULL,
    PRIMARY KEY(project,id), UNIQUE(project,revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS search_entries(
    project TEXT NOT NULL, book TEXT NOT NULL, session TEXT NOT NULL, id TEXT NOT NULL,
    title TEXT NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY(project,book,id), FOREIGN KEY(project,book) REFERENCES books(project,id)
  ) STRICT;
`;

function summarize(row: Session) {

  const { id, name, stage, parent, state, bEnabled, created, modified } = row;
  return { id, name, stage, parent, state, bEnabled, created, modified, activity: row.activity };
}

function indexBook(db: DatabaseSync, project: string, book: Requirement) {

  db.prepare('DELETE FROM search_entries WHERE project=? AND book=?').run(project, book.id);
  const insert = db.prepare('INSERT INTO search_entries VALUES(?,?,?,?,?,?)');

  for (const item of book.sessions) {
    if (stateOf(book, item.id) === 'trash') {
      continue;
    }

    insert.run(project, book.id, item.id, item.id, item.name, item.name);

    for (const message of item.messages) {
      insert.run(project, book.id, item.id, message.id, item.name, message.text);
    }
  }
}

export function persistBook(db: DatabaseSync, project: string, book: Requirement) {

  const { id, name, version, created, modified, state } = book;
  const info: Summary = { id, name, version, created, modified, state, sessions: book.sessions.map(summarize) };
  const text = JSON.stringify(book);

  if (text.length > 4000000) {
    throw new Error('单个需求记录过大，请在新的需求中继续。');
  }

  db.prepare(`
    INSERT INTO books VALUES(?,?,?,?)
    ON CONFLICT(project,id) DO UPDATE SET document=excluded.document,summary=excluded.summary
  `).run(project, id, JSON.stringify(info), text);
  indexBook(db, project, book);
}

function migrateProbes(db: DatabaseSync) {

  const rows = db.prepare("SELECT * FROM events WHERE kind='create' ORDER BY revision").all();

  for (const item of rows) {
    const id = String(item.id);
    const project = String(item.project);
    const book = newBook(id, String(item.text), '', Number(item.time));
    const session = newSession(randomUUID(), '', '讨论', '联调会话', book.created);
    const history = db.prepare('SELECT * FROM events WHERE project=? AND topic=? ORDER BY revision').all(project, id);

    for (const event of history) {
      if (event.kind === 'message') {
        session.messages.push({
          id: String(event.id), kind: '消息', source: '', time: Number(event.time),
          author: String(event.author), text: String(event.text),
        });
      }

      book.modified = Number(event.time);
    }

    session.modified = book.modified;
    book.sessions.push(session);
    book.version = 1;
    book.log.push({ text: '从第一阶段联调记录升级', time: Date.now() });
    persistBook(db, project, book);
  }
}

function rebuild(db: DatabaseSync) {

  db.exec('DELETE FROM search_entries');

  for (const item of db.prepare('SELECT project,document FROM books').all()) {
    indexBook(db, String(item.project), JSON.parse(String(item.document)));
  }
}

export function prepareStorage(db: DatabaseSync, directory: string, existing: number) {

  if (existing > schemaVersion) {
    throw new Error('本机数据版本较新，请更新 ChatManager。');
  }

  if (existing > 0 && existing < schemaVersion) {
    const name = 'before-v3-' + randomUUID() + '.sqlite';
    db.prepare('VACUUM INTO ?').run(join(directory, name));
  }

  db.exec('BEGIN IMMEDIATE');

  try {
    db.exec(schema);

    if (existing === 1) {
      migrateProbes(db);
    }

    rebuild(db);
    db.exec('PRAGMA user_version=3');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
