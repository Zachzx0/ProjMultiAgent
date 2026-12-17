import type { SQLInputValue } from 'node:sqlite';
import { canonical } from '../session-reader/paths';
import type { Catalog, Detail, Entry, History, Query, ResultPage, Roots, Summary } from '../protocol/types';
import { defaultQuery } from '../protocol/types';
import { phases, runtimeNames } from '../workflow';
import { Store, HubFailure } from './store';

interface Raw extends Summary {
  archived: number;

  pinned: number;

  nativeArchived: number;

  tagList: string;
}

// 优先使用最深的匹配根。多个工作区共用该根时保留会话自身的工作目录。
const mainWorkspace = `coalesce((SELECT CASE WHEN count(*)=1 THEN min(wr.name) END
  FROM workspace_roots wr WHERE c.normalized=wr.root OR substr(c.normalized,1,length(wr.root)+1)=wr.root||'/'
    OR (wr.root='/' AND substr(c.normalized,1,1)='/')
  GROUP BY wr.root ORDER BY length(wr.root) DESC LIMIT 1),c.cwd)`;
const dimensions = ['project', 'source', 'model', 'branch', 'repo', 'worktree', 'phase', 'runtime'];
const flags: Record<string, string> = {
  agent: "CASE WHEN c.parent='' THEN '主会话' ELSE '子会话' END",
  archive: "CASE c.archived WHEN 1 THEN '已归档' ELSE '未归档' END",
  pin: "CASE c.pinned WHEN 1 THEN '已置顶' ELSE '未置顶' END",
  read: "CASE WHEN EXISTS(SELECT 1 FROM message_index mi WHERE mi.id=c.id AND mi.seq>c.cursor AND mi.role='assistant') THEN '未读' ELSE '已读' END",
};
const extras = `(SELECT count(*) FROM message_index mi WHERE mi.id=c.id AND mi.seq>c.cursor AND mi.role='assistant') unread,
  (SELECT json_group_array(name) FROM session_tags t WHERE t.id=c.id) tagList`;

function card(row: Raw): Summary {

  const { pinned, archived, nativeArchived, tagList, ...rest } = row;
  return {
    ...rest, bPinned: Boolean(pinned), bArchived: Boolean(archived), bNativeArchived: Boolean(nativeArchived),
    tags: JSON.parse(tagList),
  };
}

function placeholders(values: string[]) {

  return Array(values.length).fill('?').join(',');
}

function hasValues(values: string[] = []) {

  return values.length > 0;
}

class Conditions {
  public where: string[] = [];

  public values: SQLInputValue[] = [];

  public prefix = '';

  public join = '';

  public match = "'' hit,-1 anchor";

  public constructor(query: Query, id: string) {

    if (id) {
      this.where.push('c.id=?');
      this.values.push(id);
    } else {
      if (query.q) {
        this.search(query.q);
      }

      this.filter(query);
    }
  }

  private search(phrase: string) {

    let subquery = 'SELECT id,min(seq) seq FROM message_index WHERE instr(text,?)>0 GROUP BY id';
    let searchValue = phrase;

    if (Array.from(phrase).length >= 3) {
      subquery = `SELECT m.id,min(m.seq) seq FROM message_fts f JOIN message_index m ON m.rowid=f.rowid
        WHERE message_fts MATCH ? GROUP BY m.id`;
      searchValue = '"' + phrase.replaceAll('"', '""') + '"';
    } else if (/[a-z]/i.test(phrase)) {
      subquery = 'SELECT id,min(seq) seq FROM message_index WHERE instr(lower(text),lower(?))>0 GROUP BY id';
    }

    this.prefix = 'WITH hits AS MATERIALIZED (' + subquery + ') ';
    this.join = ' LEFT JOIN hits h ON h.id=c.id LEFT JOIN message_index x ON x.id=h.id AND x.seq=h.seq ';
    this.match = `coalesce(substr(x.text,max(1,instr(lower(x.text),lower(?))-38),160),'') hit,coalesce(h.seq,-1) anchor`;
    this.values.push(searchValue, phrase);
    this.where.push(`(h.id IS NOT NULL OR instr(lower(c.title),lower(?))>0 OR instr(lower(c.id),lower(?))>0
        OR instr(lower(c.cwd),lower(?))>0 OR instr(lower(c.path),lower(?))>0)`);
    this.values.push(phrase, phrase, phrase, phrase);
  }

  private filter(query: Query) {

    const { facets, since, until } = query;

    if (!hasValues(facets.archive)) {
      this.where.push('c.archived=0');
    }

    if (!hasValues(facets.agent)) {
      this.where.push("c.parent=''");
    }

    if (query.createdSince) {
      this.where.push('c.created>=?');
      this.values.push(query.createdSince);
    }

    if (query.createdUntil) {
      this.where.push('c.created>0 AND c.created<?');
      this.values.push(query.createdUntil);
    }

    if (since) {
      this.where.push('c.lastAt>=?');
      this.values.push(since);
    }

    if (until) {
      this.where.push('c.lastAt>0 AND c.lastAt<?');
      this.values.push(until);
    }

    for (const [field, values] of Object.entries(facets)) {
      if (!hasValues(values)) {
        continue;
      }

      const marks = placeholders(values);

      if (field === 'mainWorkspace') {
        this.where.push(mainWorkspace + ' IN (' + marks + ')');
        this.values.push(...values);
      } else if (field === 'workspace') {
        this.where.push(`EXISTS(SELECT 1 FROM workspace_roots wr WHERE wr.name IN (${marks})
          AND (c.normalized=wr.root OR substr(c.normalized,1,length(wr.root)+1)=wr.root||'/'
            OR (wr.root='/' AND substr(c.normalized,1,1)='/')))`);
        this.values.push(...values);
      } else if (field === 'cwd') {
        const paths: string[] = [];

        for (const path of values) {
          const root = canonical(path);
          const prefix = root === '/' ? '/' : root + '/';
          paths.push('(c.normalized=? OR substr(c.normalized,1,?)=?)');
          this.values.push(root, Array.from(prefix).length, prefix);
        }

        this.where.push('(' + paths.join(' OR ') + ')');
      } else if (field === 'tag') {
        this.where.push('EXISTS(SELECT 1 FROM session_tags st WHERE st.id=c.id AND st.name IN (' + marks + '))');
        this.values.push(...values);
      } else if (dimensions.includes(field)) {
        this.where.push('c.' + field + ' IN (' + marks + ')');
        this.values.push(...values);
      } else if (Object.hasOwn(flags, field)) {
        this.where.push(flags[field] + ' IN (' + marks + ')');
        this.values.push(...values);
      } else {
        throw new HubFailure('筛选项不受支持');
      }
    }
  }
}

export class Queries {
  private readonly store: Store;

  public constructor(store: Store) {

    this.store = store;
  }

  public list(query: Query, id = ''): ResultPage {

    const conditions = new Conditions(query, id);
    const { prefix, join, match, values } = conditions;
    const where = conditions.where.length ? ' WHERE ' + conditions.where.join(' AND ') : '';
    const sort = ['created', 'updated', 'changed'].includes(query.sort) ? query.sort : 'lastAt';
    const from = ' FROM cards c' + join + where;
    const countValues = values.slice();

    if (prefix) {
      countValues.splice(1, 1);
    }

    const { total } = this.store.get<{ total: number }>(prefix + 'SELECT count(*) total' + from, ...countValues);
    const sql = prefix + 'SELECT c.*,' + mainWorkspace + ' mainWorkspace,' + extras + ',' + match + from
      + ' ORDER BY c.pinned DESC,c.' + sort + ' DESC,c.id ASC LIMIT ? OFFSET ?';
    const rows = this.store.all<Raw>(sql, ...values, query.limit, query.offset);
    return { sessions: rows.map(card), total };
  }

  public history(id: string) {

    return this.store.all<History>('SELECT * FROM session_state_history WHERE id=? ORDER BY version', id);
  }

  public detail(id: string, before = -1, anchor = -1, after = -1, limit = 60): Detail {

    const session = this.list(defaultQuery(), id).sessions[0];

    if (!session) {
      throw new HubFailure('未找到会话', 'not_found');
    }

    let messages: Entry[];

    if (after >= 0) {
      messages = this.store.all<Entry>('SELECT seq,time,role,text FROM message_index WHERE id=? AND seq>? ORDER BY seq LIMIT ?', id, after, limit);
    } else if (anchor >= 0) {
      const earlier = this.store.all<Entry>('SELECT seq,time,role,text FROM message_index WHERE id=? AND seq<? ORDER BY seq DESC LIMIT ?', id, anchor, Math.floor(limit / 2));
      const rest = this.store.all<Entry>('SELECT seq,time,role,text FROM message_index WHERE id=? AND seq>=? ORDER BY seq LIMIT ?', id, anchor, limit - earlier.length);
      messages = [...earlier.reverse(), ...rest];
    } else {
      const upper = before < 0 ? Number.MAX_SAFE_INTEGER : before;
      messages = this.store.all<Entry>('SELECT seq,time,role,text FROM message_index WHERE id=? AND seq<? ORDER BY seq DESC LIMIT ?', id, upper, limit).reverse();
    }

    const draft = this.store.get<{ text: string }>('SELECT text FROM session_drafts WHERE id=?', id);
    const first = messages[0];
    const last = messages[messages.length - 1];
    const bEarlier = first ? Boolean(this.store.get('SELECT 1 FROM message_index WHERE id=? AND seq<?', id, first.seq)) : false;
    const bLater = last ? Boolean(this.store.get('SELECT 1 FROM message_index WHERE id=? AND seq>?', id, last.seq)) : false;
    return { session, history: this.history(id), messages, bEarlier, bLater, draft: draft ? draft.text : '' };
  }

  public catalog(): Catalog {

    const facets: Record<string, string[]> = {
      agent: ['主会话', '子会话'], archive: ['未归档', '已归档'], pin: ['已置顶', '未置顶'], read: ['未读', '已读'],
      phase: ['', ...Object.keys(phases)], runtime: Object.keys(runtimeNames),
    };

    for (const key of ['project', 'cwd', 'repo', 'branch', 'source', 'model', 'worktree']) {
      facets[key] = this.distinct('SELECT DISTINCT ' + key + ' value FROM cards ORDER BY value');
    }

    const projects = this.roots('project_roots');
    const workspaces = this.roots('workspace_roots');
    facets.mainWorkspace = this.distinct('SELECT DISTINCT ' + mainWorkspace + ' value FROM cards c ORDER BY value');
    facets.workspace = this.distinct('SELECT name value FROM workspaces ORDER BY name');
    facets.tag = this.distinct('SELECT DISTINCT name value FROM session_tags ORDER BY name');

    const saved = [];

    for (const filter of this.store.all<{ name: string; query: string }>('SELECT * FROM saved_filters ORDER BY name')) {
      saved.push({ name: filter.name, query: { ...defaultQuery(), ...JSON.parse(filter.query) } });
    }

    const { count } = this.store.get<{ count: number }>('SELECT count(*) count FROM sessions WHERE available');
    return { projects, workspaces, facets, saved, diagnostics: [], bScanning: false, bDemo: false, count };
  }

  private roots(table: string) {

    const rows = this.store.all<{ name: string; paths: string }>(
      'SELECT name,json_group_array(root) paths FROM ' + table + ' GROUP BY name ORDER BY name',
    );
    const result: Roots[] = [];

    for (const row of rows) {
      result.push({ name: row.name, roots: JSON.parse(row.paths) });
    }

    return result;
  }

  private distinct(sql: string) {

    const result: string[] = [];

    for (const row of this.store.all<{ value: string }>(sql)) {
      result.push(row.value);
    }

    return result;
  }
}
