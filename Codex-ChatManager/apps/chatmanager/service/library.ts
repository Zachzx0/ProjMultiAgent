import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Evidence, Preferences, Profile } from '../../../packages/chatmanager/work';
import {
  stateOf, sessionById, type Change, type Draft, type Focus, type Hit, type Library,
  type Requirement, type SaveDraft, type Summary,
} from '../../../packages/chatmanager/records';
import { digest, fuzzyMatch, writable } from './context';
import { newBook, revise, type Origin } from './requirements';
import { persistBook } from './storage';

export interface Interaction {
  apply: (project: string, book: Requirement, command: Change, host: string, focus: string) => void;
}

export interface Stored {
  project: string;

  book: Requirement;
}

function parseBook(document: string): Requirement {

  const book: Requirement = JSON.parse(document);
  book.jobs ??= [];

  for (const node of book.sessions) {
    node.turns ??= [];
    node.holds ??= [];
  }

  return book;
}

export interface Receipt {
  book: string;

  session: string;
}

function checkVersion(version: number, expected: number) {

  if (version !== expected) {
    throw new Error('另一端已更新此内容。已保留你的输入，请对照最新版本再保存。');
  }
}

function titleMatch(query: string, entry: Hit) {

  return fuzzyMatch(query, entry.text);
}

export class LibraryStore {
  private readonly db: DatabaseSync;

  public constructor(db: DatabaseSync) {

    this.db = db;
  }

  public load(project: string, id: string): Requirement {

    const row = this.db.prepare('SELECT document FROM books WHERE project=? AND id=?').get(project, id);

    if (!row) {
      throw new Error('当前项目没有此需求。');
    }

    return parseBook(String(row.document));
  }

  public allBooks(): Stored[] {

    const results: Stored[] = [];

    for (const row of this.db.prepare('SELECT project,document FROM books').all()) {
      results.push({ project: String(row.project), book: parseBook(String(row.document)) });
    }

    return results;
  }

  public preferences(): Preferences {

    const row = this.db.prepare('SELECT revision,profiles FROM preferences WHERE id=1').get();
    let result: Preferences = { revision: 0, profiles: {} };

    if (row) {
      result = { revision: Number(row.revision), profiles: JSON.parse(String(row.profiles)) };
    }

    return result;
  }

  public theme() {

    const row = this.db.prepare('SELECT theme FROM appearance WHERE id=1').get();
    let value = 'host';

    if (row) {
      value = String(row.theme);
    }

    return value;
  }

  public saveTheme(value: string) {

    this.db.prepare('INSERT OR REPLACE INTO appearance VALUES(1,?)').run(value);
  }

  public setDefault(project: string, id: string, version: number, stage: string, profile?: Profile) {

    const stamp = digest(['defaults', version, stage, profile]);

    if (!this.previous(project, id, stamp)) {
      const current = this.preferences();
      checkVersion(current.revision, version);

      if (profile) {
        current.profiles[stage] = profile;
      } else {
        delete current.profiles[stage];
      }

      this.db.exec('BEGIN IMMEDIATE');

      try {
        this.db.prepare('INSERT OR REPLACE INTO preferences VALUES(1,?,?)').run(version + 1, JSON.stringify(current.profiles));
        this.receipt(project, id, stamp, { book: '', session: '' });
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  public evidence(project: string, book: string, id: string): Evidence {

    const sql = 'SELECT document FROM evidence WHERE project=? AND book=? AND id=?';
    const row = this.db.prepare(sql).get(project, book, id);

    if (!row) {
      throw new Error('未找到本次改动证据。');
    }

    return JSON.parse(String(row.document));
  }

  public addEvidence(project: string, book: string, item: Evidence) {

    this.db.prepare('INSERT INTO evidence VALUES(?,?,?,?)').run(project, book, item.id, JSON.stringify(item));
  }

  public event(project: string, book: Requirement, session: string, text: string, evidence?: Evidence) {

    const stamp = Math.max(Date.now(), book.modified + 1);
    const node = sessionById(book, session);

    if (node) {
      node.modified = stamp;
    }

    book.version += 1;
    book.modified = stamp;
    book.log.push({ time: stamp, text });
    this.db.exec('BEGIN IMMEDIATE');

    try {
      if (evidence) {
        this.addEvidence(project, book.id, evidence);
      }

      persistBook(this.db, project, book);
      this.receipt(project, randomUUID(), digest([book.id, book.version, stamp]), { book: book.id, session });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public snapshot(project: string, focus: Focus) {

    const records: Summary[] = [];

    for (const row of this.db.prepare('SELECT summary FROM books WHERE project=? ORDER BY rowid DESC').all(project)) {
      records.push(JSON.parse(String(row.summary)));
    }

    const output: Library = { records, focus, revision: this.revision(project), draft: { version: 0, text: '' } };

    if (focus.requirement) {
      output.book = this.load(project, focus.requirement);

      if (focus.session) {
        output.draft = this.draft(project, focus.requirement, focus.session);
      }
    }

    return output;
  }

  public search(project: string, book: Requirement, query: string) {

    const hits: Hit[] = [];
    const entries = this.db.prepare(`
      SELECT id,session,title,text FROM search_entries WHERE project=? AND book=? ORDER BY rowid DESC
    `).iterate(project, book.id);

    for (const row of entries) {
      const item = { id: String(row.id), session: String(row.session), title: String(row.title), text: String(row.text) };

      if (titleMatch(query, item)) {
        hits.push(item);
      }

      if (hits.length >= 80) {
        break;
      }
    }

    return hits;
  }

  public previous(project: string, id: string, fingerprint: string) {

    const prior = this.db.prepare('SELECT digest,book,session FROM updates WHERE project=? AND id=?').get(project, id);
    let result;

    if (prior) {
      if (prior.digest !== fingerprint) {
        throw new Error('同一请求编号不能用于另一项操作。');
      }

      result = { book: String(prior.book), session: String(prior.session) };
    }

    return result;
  }

  public change(project: string, command: Change, author: string, fingerprint: string, origin?: Origin, interaction?: Interaction) {

    const time = Date.now();
    let book: Requirement;

    if (command.action === 'new') {
      const existing = this.db.prepare('SELECT 1 FROM books WHERE project=? AND id=?').get(project, command.id);

      if (existing) {
        throw new Error('这个编号已属于现有需求。');
      }

      book = newBook(command.id, command.name ?? '', command.description ?? '', time);
    } else {
      book = this.load(project, command.requirement);
    }

    checkVersion(book.version, command.version);
    const priorDescription = book.description;
    const session = revise(book, command, author, time, origin);
    const result = { book: book.id, session };
    this.db.exec('BEGIN IMMEDIATE');

    try {
      if (interaction) {
        const update = { ...command };

        if (book.description === priorDescription) {
          delete update.description;
        }

        interaction.apply(project, book, update, author, session);
      }

      persistBook(this.db, project, book);

      if (command.action === 'send' || command.action === 'ask') {
        if (command.draftVersion !== undefined) {
          this.writeInput(project, book.id, session, command.draftVersion, '');
        }
      }

      this.receipt(project, command.id, fingerprint, result);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    return result;
  }

  public save(project: string, input: SaveDraft, author: string) {

    const { binding, ...content } = input;
    const fingerprint = digest([author, content]);

    if (!this.previous(project, input.id, fingerprint)) {
      const book = this.load(project, input.requirement);
      writable(book, input.session);
      this.db.exec('BEGIN IMMEDIATE');

      try {
        this.writeInput(project, input.requirement, input.session, input.version, input.text);
        this.receipt(project, input.id, fingerprint, { book: input.requirement, session: input.session });
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }

    return this.draft(project, input.requirement, input.session);
  }

  private draft(project: string, book: string, session: string): Draft {

    const query = 'SELECT version,text FROM inputs WHERE project=? AND book=? AND session=?';
    const row = this.db.prepare(query).get(project, book, session);
    let result = { version: 0, text: '' };

    if (row) {
      result = { version: Number(row.version), text: String(row.text) };
    }

    return result;
  }

  private writeInput(project: string, book: string, session: string, version: number, text: string) {

    const old = this.draft(project, book, session);
    checkVersion(old.version, version);
    this.db.prepare(`
      INSERT INTO inputs VALUES(?,?,?,?,?)
      ON CONFLICT(project,book,session) DO UPDATE SET text=excluded.text,version=excluded.version
    `).run(project, book, session, version + 1, text);
  }

  private revision(project: string) {

    const row = this.db.prepare('SELECT MAX(revision) AS value FROM updates WHERE project=?').get(project);
    let revision = 0;

    if (row) {
      revision = Number(row.value);
    }

    return revision;
  }

  private receipt(project: string, id: string, fingerprint: string, result: Receipt) {

    const next = this.revision(project) + 1;
    this.db.prepare('INSERT INTO updates VALUES(?,?,?,?,?,?,?)')
      .run(project, id, fingerprint, result.book, result.session, next, Date.now());
  }
}

export function checkFocus(book: Requirement, session: string) {

  if (session) {
    if (!sessionById(book, session)) {
      throw new Error('当前需求没有此会话。');
    }
  }

  if (stateOf(book, session) === 'trash') {
    throw new Error('请先从回收站恢复。');
  }
}
