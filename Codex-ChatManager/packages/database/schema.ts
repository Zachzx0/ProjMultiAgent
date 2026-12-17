export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, dataSource TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '', normalized TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL DEFAULT '',
  repo TEXT NOT NULL DEFAULT '', worktree TEXT NOT NULL DEFAULT '', parent TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
  nativeArchived INTEGER NOT NULL DEFAULT 0, path TEXT NOT NULL DEFAULT '',
  lastAt INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', available INTEGER NOT NULL DEFAULT 1,
  sources TEXT NOT NULL DEFAULT '', UNIQUE(dataSource,id)
);
CREATE INDEX IF NOT EXISTS latest ON sessions(available,parent,nativeArchived,lastAt DESC,id);
CREATE INDEX IF NOT EXISTS directory ON sessions(normalized);
CREATE TABLE IF NOT EXISTS session_metadata(
  id TEXT PRIMARY KEY, alias TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '', archive INTEGER NOT NULL DEFAULT -1
);
CREATE TABLE IF NOT EXISTS session_workflows(
  id TEXT PRIMARY KEY, phase TEXT NOT NULL, iteration INTEGER NOT NULL, version INTEGER NOT NULL, changed INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session_state_history(
  requestId TEXT PRIMARY KEY, id TEXT NOT NULL, previous TEXT NOT NULL, phase TEXT NOT NULL, iteration INTEGER NOT NULL,
  version INTEGER NOT NULL, changed INTEGER NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL, UNIQUE(id,version)
);
CREATE TABLE IF NOT EXISTS projects(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS project_roots(name TEXT NOT NULL, root TEXT NOT NULL, PRIMARY KEY(name,root));
CREATE TABLE IF NOT EXISTS workspaces(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS workspace_roots(name TEXT NOT NULL, root TEXT NOT NULL, PRIMARY KEY(name,root));
CREATE TABLE IF NOT EXISTS session_read_states(id TEXT PRIMARY KEY, cursor INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS session_drafts(id TEXT PRIMARY KEY, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tags(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS session_tags(id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(id,name));
CREATE TABLE IF NOT EXISTS saved_filters(name TEXT PRIMARY KEY, query TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS message_index(
  rowid INTEGER PRIMARY KEY, id TEXT NOT NULL, seq INTEGER NOT NULL, time INTEGER NOT NULL,
  role TEXT NOT NULL, text TEXT NOT NULL, UNIQUE(id,seq)
);
CREATE INDEX IF NOT EXISTS message_time ON message_index(id,time DESC,seq DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(text,content='message_index',content_rowid='rowid',tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS add_search AFTER INSERT ON message_index BEGIN
  INSERT INTO message_fts(rowid,text) VALUES(new.rowid,new.text);
END;
CREATE TRIGGER IF NOT EXISTS del_search AFTER DELETE ON message_index BEGIN
  INSERT INTO message_fts(message_fts,rowid,text) VALUES('delete',old.rowid,old.text);
END;
CREATE TABLE IF NOT EXISTS sync_cursors(
  path TEXT PRIMARY KEY, id TEXT NOT NULL, identity TEXT NOT NULL, offset INTEGER NOT NULL, size INTEGER NOT NULL,
  modified REAL NOT NULL, fingerprint TEXT NOT NULL, errors INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS activity(
  id TEXT PRIMARY KEY, runtime TEXT NOT NULL, confirmed INTEGER NOT NULL, owner TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS receipts(
  requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_threads(
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, heartbeat INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS execution_requests(
  requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS last_message(
  id TEXT PRIMARY KEY, role TEXT NOT NULL, digest TEXT NOT NULL, channel TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS indexed_pages(id TEXT PRIMARY KEY, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS file_session ON sync_cursors(id);
CREATE TABLE IF NOT EXISTS hub_identity(
  source TEXT NOT NULL PRIMARY KEY
);
CREATE VIEW IF NOT EXISTS cards AS
SELECT s.id,coalesce(nullif(m.alias,''),nullif(s.title,''),s.id) title,s.cwd,s.normalized,s.source,s.origin,s.model,
       s.branch,s.repo,s.worktree,s.parent,s.created,s.updated,s.path,s.lastAt,s.summary,s.sources,
       CASE WHEN coalesce(m.archive,-1)=-1 THEN s.nativeArchived ELSE m.archive END archived,
       s.nativeArchived,coalesce(m.pinned,0) pinned,coalesce(m.note,'') note,
       coalesce(w.phase,'') phase,coalesce(w.iteration,0) iteration,coalesce(w.version,0) version,
       coalesce(w.changed,0) changed,coalesce(a.runtime,'unknown') runtime,coalesce(a.confirmed,0) confirmed,
       coalesce(r.cursor,-1) cursor,
       coalesce((SELECT name FROM project_roots p WHERE s.normalized=p.root OR
         substr(s.normalized,1,length(p.root)+1)=p.root||'/' OR (p.root='/' AND substr(s.normalized,1,1)='/')
         ORDER BY length(root) DESC,name LIMIT 1),hub_basename(s.cwd)) project
FROM sessions s LEFT JOIN session_metadata m ON m.id=s.id LEFT JOIN session_workflows w ON w.id=s.id
LEFT JOIN activity a ON a.id=s.id LEFT JOIN session_read_states r ON r.id=s.id WHERE s.available=1;
PRAGMA user_version=2;
`;
