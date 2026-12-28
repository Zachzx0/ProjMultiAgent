import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { fixture } from './fixture.mjs';

const { root, home, alpha, beta, empty } = await fixture();
const output = join(root, 'store.mjs');
await build({
  entryPoints: ['apps/chatmanager/service/store.ts'],
  outfile: output, platform: 'node', target: 'node24', bundle: true, format: 'esm',
});
const { WorkspaceStore } = await import(pathToFileURL(output).href);
const oldId = randomUUID();
const editorId = randomUUID();
const file = join(home, 'workspace.sqlite');

function folderIdentity(path) {

  const stats = statSync(path, { bigint: true });
  return [stats.dev, stats.ino].join('-');
}

function seed() {

  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, identity TEXT NOT NULL,
      approved INTEGER NOT NULL, lastChange TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE books (
      project TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
      summary TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY(project,id)
    ) STRICT;
    PRAGMA user_version=3;
  `);
  const insert = db.prepare('INSERT INTO projects VALUES(?,?,?,?,?)');
  insert.run(oldId, alpha, folderIdentity(alpha), 1, '历史记录');
  insert.run(editorId, beta, folderIdentity(beta), 0, '');
  db.prepare('INSERT INTO books VALUES(?,?,?,?)').run(oldId, 'book', '{}', '{"id":"book","sessions":[]}');
  db.close();
}

function isBackup(name) {

  return name.startsWith('before-v4-');
}

function verifyMigration(store) {

  const old = store.approved(oldId);
  assert.equal(old.name, 'Demo');
  assert.equal(old.bStandalone, false);
  assert.equal(store.read(oldId).lastChange, '历史记录');
  assert.throws(store.approved.bind(store, editorId), /确认/);
  assert.equal(store.open(beta, false).id, editorId);
  assert.equal(store.catalog(new Set()).length, 1);

  const extra = store.create('第二个项目', beta, false);
  assert.equal(store.matching(beta).length, 2);
  assert.throws(store.open.bind(store, beta, true), /多个项目/);
  assert.throws(store.open.bind(store, empty, true, extra.id), /不匹配/);
  assert.deepEqual(store.matching(empty), []);
  assert.equal(store.open(beta, true, extra.id).id, extra.id);
  assert.throws(store.approved.bind(store, editorId), /确认/);
  assert.equal(store.open(beta, true, editorId).bApproved, true);
}

function verifyUpgrade(store) {

  const project = store.create('独立项目', '', false);
  const other = store.create('另一项目', '', false);
  assert.equal(project.bStandalone, true);
  assert.equal(project.path, '');
  store.checkProject(project.id);
  store.record(project.id, 'Codex', { op: 'create', id: randomUUID(), text: '需求' });
  assert.throws(store.upgrade.bind(store, project.id, alpha, true), /EEXIST/);
  assert.equal(store.resolveProject(project.id).bStandalone, true);
  assert.throws(store.upgrade.bind(store, project.id, join(home, '禁止'), true), /本机数据/);
  assert.equal(existsSync(join(home, '禁止')), false);

  const upgraded = store.upgrade(project.id, alpha, false);
  assert.equal(upgraded.id, project.id);
  assert.equal(upgraded.name, project.name);
  assert.equal(upgraded.bStandalone, false);
  assert.equal(store.read(upgraded.id).entries[0].text, '需求');
  assert.equal(store.read(oldId).entries.length, 0);
  assert.throws(store.upgrade.bind(store, upgraded.id, beta, false), /不能更换/);

  const folder = join(root, '新建目录');
  const created = store.create('新建工程', folder, true);
  assert.equal(created.path, folder);
  assert.ok(statSync(folder).isDirectory());
  return { upgraded, other };
}

function verifyFiles() {

  const backups = readdirSync(home).filter(isBackup);
  assert.equal(backups.length, 1);
  const backup = new DatabaseSync(join(home, backups[0]), { readOnly: true });
  assert.equal(backup.prepare('PRAGMA user_version').get().user_version, 3);
  assert.equal(backup.prepare('SELECT approved FROM projects WHERE id=?').get(editorId).approved, 0);
  backup.close();

  const db = new DatabaseSync(file, { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('SELECT project FROM books').get().project, oldId);
  db.close();
}

seed();
const store = new WorkspaceStore(home);
verifyMigration(store);
const { upgraded, other } = verifyUpgrade(store);
store.close();

const reopened = new WorkspaceStore(home);
assert.deepEqual(reopened.approved(upgraded.id), upgraded);
assert.deepEqual(reopened.approved(other.id), other);
reopened.close();
verifyFiles();
console.log('PASS v3 迁移、备份、目录授权、独立项目升级与重启恢复');
