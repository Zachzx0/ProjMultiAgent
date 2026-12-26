import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { action, fixture } from './fixture.mjs';

const { root, home, alpha } = await fixture();
const entry = join(root, 'stores.mjs');

await build({
  stdin: {
    contents: [
      "export { WorkspaceStore } from './apps/chatmanager/service/store';",
      "export { LibraryStore } from './apps/chatmanager/service/library';",
      "export { Projects } from './apps/chatmanager/service/projects';",
      "export { trustedRoots } from './apps/chatmanager/vscode/roots';",
      "export { Store } from './packages/database/store';",
    ].join('\n'),
    resolveDir: process.cwd(), loader: 'ts',
  },
  outfile: entry, platform: 'node', target: 'node24', bundle: true, format: 'esm',
});

const { WorkspaceStore, LibraryStore, Projects, Store, trustedRoots } = await import(pathToFileURL(entry).href);
const original = randomUUID();
const oldText = '升级前已保存的消息';

function workspaceAccess() {

  const folders = [
    { uri: { scheme: 'file', fsPath: alpha } },
    { uri: { scheme: 'vscode-remote', fsPath: home } },
    { uri: { scheme: 'file', fsPath: '//not-a-root/blocked' } },
    { uri: { scheme: 'file', fsPath: join(root, 'missing') } },
  ];
  assert.equal(trustedRoots(false, '', folders).size, 0);
  assert.equal(trustedRoots(true, 'remote', folders).size, 0);
  assert.deepEqual([...trustedRoots(true, '', folders).keys()], [alpha]);
  console.log('PASS 2.8 · simulated trust and remote flags, virtual, unavailable and UNC roots excluded');
}

function seed(directory, bBroken) {

  const old = new WorkspaceStore(directory);
  const project = old.open(alpha, true);
  old.record(project.id, 'VS Code', { id: original, op: 'create', text: '旧版需求' });
  old.record(project.id, 'Codex', { id: randomUUID(), op: 'message', topic: original, text: oldText });
  old.close();

  const db = new DatabaseSync(join(directory, 'workspace.sqlite'));
  db.exec('DROP TABLE search_entries; DROP TABLE inputs; DROP TABLE updates; DROP TABLE books; PRAGMA user_version=1;');

  if (bBroken) {
    db.exec('CREATE TABLE books(unexpected INTEGER)');
  }

  db.close();
  return project.id;
}

function oldData(path) {

  const db = new DatabaseSync(path, { readOnly: true });

  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(db.prepare('SELECT text FROM events WHERE revision=2').get().text, oldText);
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE name='updates'").get().total, 0);
  } finally {
    db.close();
  }
}

function openDamaged(directory) {

  const bad = new WorkspaceStore(directory);
  bad.close();
}

async function checkBackup(directory) {

  const files = await readdir(directory);
  const backups = files.filter(isBackup);
  assert.equal(backups.length, 1);
  oldData(join(directory, backups[0]));
}

function isBackup(file) {

  return file.startsWith('before-v3-');
}

async function upgradeFailure() {

  const test = join(root, 'failed');
  await mkdir(test);
  seed(test, true);
  assert.throws(openDamaged.bind(null, test), /books/);
  oldData(join(test, 'workspace.sqlite'));
  await checkBackup(test);
  console.log('PASS 2.7 · interrupted migration left v1 data, schema and rollback copy intact');
}

function change(current, kind, rest) {

  const { book, focus } = current.library;
  return action(current.binding, 'change', {
    version: book.version, requirement: book.id, session: focus.session, action: kind, ...rest,
  });
}

function task(code, needs) {

  return { task: { code, needs, text: '整理' + code, files: 'src', decisions: [], acceptance: '核对结果' } };
}

function checkCycle(call, current) {

  const plan = call(change(current, 'session', { name: '计划乙', stage: '计划', session: '' })).current;
  const second = call(change(plan, 'task', task('', ['T01']))).current;
  const firstId = second.library.book.sessions[1].id;
  const cycle = change(second, 'task', { ...task('T01', ['T02']), session: firstId });
  assert.throws(call.bind(null, cycle), /循环/);
  assert.throws(call.bind(null, change(second, 'task', task('T02', ['T02']))), /循环/);
  assert.throws(call.bind(null, change(second, 'task', task('T02', ['T09']))), /同一需求/);
  assert.equal(call({ op: 'read', binding: second.binding }).current.library.revision, second.library.revision);
  console.log('PASS independent plans · cross-plan dependency, cycles and invalid task rejected without revision change');
}

function createRecord(project) {

  const store = new WorkspaceStore(home);
  let expected;

  try {
    const api = new Projects(store);
    const call = api.handle.bind(api, 'first', 'VS Code');
    const { binding } = call({ op: 'workspace', path: alpha }).current;
    const start = call({ op: 'focus', binding, requirement: original, session: '' }).current;
    assert.equal(start.library.book.sessions[0].messages[0].text, oldText);
    assert.equal(start.entries.length, 2);
    const duplicate = action(binding, 'change', { id: original, requirement: '', version: 0, name: '同编号', action: 'new' });
    assert.throws(call.bind(null, duplicate), /编号/);

    const parent = start.library.book.sessions[0].id;
    const next = call(change(start, 'session', { name: '计划甲', stage: '计划', session: parent })).current;
    const sent = call(change(next, 'send', { text: '确认后仍然可读' })).current;
    const before = call(change(sent, 'confirm', {})).current;
    const { session } = before.library.focus;
    const input = action(binding, 'draft', { requirement: original, session, text: '跨端保留草稿', version: 0 });
    const result = call(input).current;
    checkCycle(call, result);
    const { book } = call({ op: 'read', binding }).current.library;
    assert.deepEqual(store.library.load(project, original), book);
    expected = { session, input, book };
  } finally {
    store.close();
  }

  return expected;
}

function independentCache() {

  const hub = new Store(join(root, 'legacy-hub.sqlite'), 'fixture');

  try {
    hub.sql('INSERT INTO session_drafts VALUES(?,?)').run(original, '只属于旧 Hub');
    hub.clearCache();
    assert.equal(hub.sql('SELECT COUNT(*) AS total FROM session_drafts').get().total, 0);
  } finally {
    hub.close();
  }

  const db = new DatabaseSync(join(home, 'workspace.sqlite'));
  db.exec('DROP TABLE search_entries');
  db.close();
}

function readOnly(project, input) {

  const db = new DatabaseSync(join(home, 'workspace.sqlite'), { readOnly: true });
  const store = new LibraryStore(db);
  const edit = { ...input, id: randomUUID(), text: '不可写', version: 1 };

  try {
    assert.throws(store.save.bind(store, project, edit, 'Codex'), /readonly/i);
    assert.equal(store.previous(project, edit.id, 'unused'), undefined);
    assert.equal(store.snapshot(project, { requirement: original, session: edit.session }).draft.text, input.text);
  } finally {
    db.close();
  }
}

function afterRestart(project, expected) {

  const store = new WorkspaceStore(home);

  try {
    const api = new Projects(store);
    const call = api.handle.bind(api, 'second', 'Codex');
    const { binding } = call({ op: 'choose', project }).current;
    const fresh = call({ op: 'focus', binding, requirement: original, session: expected.session }).current;
    assert.deepEqual(fresh.library.book, expected.book);
    assert.deepEqual(fresh.library.draft, { version: 1, text: '跨端保留草稿' });
    const lookup = call({ op: 'query', binding, cursor: fresh.library.focus.cursor, kind: 'search', text: '级存息' });
    assert.equal(lookup.lookup.hits[0].text, oldText);
    const view = api.handle('first', 'VS Code', { op: 'workspace', path: alpha });
    const replay = api.handle('first', 'VS Code', { ...expected.input, binding: view.current.binding });
    assert.equal(replay.current.library.revision, fresh.library.revision);
    console.log('PASS 2.1, 2.7 · real v1 migration, reopen, timestamps, version, draft, rebuilt search, read-only, Hub clearCache');
  } finally {
    store.close();
  }
}

workspaceAccess();
await upgradeFailure();
const project = seed(home, false);
const record = createRecord(project);
await checkBackup(home);
readOnly(project, record.input);
independentCache();
afterRestart(project, record);
