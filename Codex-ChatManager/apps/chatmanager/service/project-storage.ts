import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const columns = `
  id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, identity TEXT NOT NULL,
  approved INTEGER NOT NULL, lastChange TEXT NOT NULL DEFAULT '',
  CHECK ((path = '') = (identity = ''))
`;

export function prepareProjects(db: DatabaseSync, existing: number) {

  if (existing === 0) {
    db.exec(`CREATE TABLE projects (${columns}) STRICT`);
  } else if (existing < 4) {
    // 旧版目录有唯一约束。重建父表时保持项目编号和所有子表外键不变。
    db.exec(`CREATE TABLE projects_v4 (${columns}) STRICT`);
    const insert = db.prepare('INSERT INTO projects_v4 VALUES(?,?,?,?,?,?)');

    for (const row of db.prepare('SELECT * FROM projects').all()) {
      const path = String(row.path);
      const name = row.name ?? (basename(path) || path);
      insert.run(row.id, name, path, row.identity, row.approved, row.lastChange);
    }

    db.exec('DROP TABLE projects; ALTER TABLE projects_v4 RENAME TO projects');
  }

  db.exec('CREATE INDEX IF NOT EXISTS projects_by_path ON projects(path)');
}
