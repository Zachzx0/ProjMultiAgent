import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { Store } from '../packages/database/store';
import { Queries } from '../packages/database/query';
import { defaultQuery } from '../packages/protocol/types';
import { Synchronizer } from '../packages/session-reader/sync';
import { nativeRow } from '../packages/session-reader/record';
import { NativePages } from '../packages/session-reader/pages';
import type { JsonMap } from '../packages/codex-client/rpc';
import { profileDirectory } from '../apps/server/options';

function fixture() {

  const home = mkdtempSync(join(tmpdir(), 'codex-reader-'));
  const file = join(home, 'sessions', '2026', 'rollout-test.jsonl');
  mkdirSync(join(home, 'sessions', '2026'), { recursive: true });
  mkdirSync(join(home, 'archived_sessions'));
  const store = new Store(join(home, 'hub.sqlite'), 'test');
  const reader = new Synchronizer(store, home);
  const query = new Queries(store);
  return { store, file, reader, home, query };
}

function line(type: string, payload: unknown, time = 1000000000000) {

  return JSON.stringify({ type, payload, timestamp: new Date(time).toISOString() }) + '\n';
}

function header(id = 'example') {

  return line('session_meta', { id, cwd: 'D:\\Shared', originator: 'Codex Desktop', source: 'vscode' });
}

function message(role: string, text: string) {

  return line('response_item', { type: 'message', role, content: [{ type: 'text', text }] });
}

async function increment() {

  const { file, home, store, reader, query } = fixture();
  const first = header() + message('user', '短词') + line('event_msg', { type: 'user_message', message: '短词' });
  const tail = Buffer.from(message('assistant', '进度变化'));
  const cut = tail.indexOf(Buffer.from('进')) + 1;
  writeFileSync(file, Buffer.concat([Buffer.from(first), tail.subarray(0, cut)]));
  const original = readFileSync(file);

  await reader.rescan();
  expect(query.detail('example').messages).toHaveLength(1);
  expect(query.detail('example').session.source).toBe('桌面端');
  expect(readFileSync(file)).toEqual(original);
  store.transition({ id: 'example', requestId: 'first', phase: 'Planning', reason: '', expectedVersion: 0 }, 'test');
  await reader.rescan();
  expect(reader.bytes).toBe(0);

  appendFileSync(file, tail.subarray(cut));
  await reader.rescan();
  expect(reader.bytes).toBe(tail.length);
  expect(query.detail('example').messages[1].text).toBe('进度变化');
  appendFileSync(file, line('event_msg', { type: 'agent_message', message: '进度变化' }));
  await reader.rescan();
  expect(query.detail('example').messages).toHaveLength(2);

  const archived = join(home, 'archived_sessions', 'rollout-moved.jsonl');
  renameSync(file, archived);
  await reader.rescan();
  expect(query.list(defaultQuery()).total).toBe(0);
  expect(query.detail('example').session.bArchived).toBe(true);
  expect(query.detail('example').session.phase).toBe('Planning');

  writeFileSync(archived, header() + message('user', '截断'));
  await reader.rescan();
  expect(query.detail('example').messages).toHaveLength(1);
  expect(query.detail('example').messages[0].text).toBe('截断');

  const newFile = join(home, 'tmp');
  writeFileSync(newFile, header() + message('user', '替换') + 'malformed\n');
  renameSync(newFile, archived);
  await reader.rescan();
  expect(query.detail('example').messages[0].text).toBe('替换');
  expect(reader.diagnostics.join('')).toContain('格式异常');

  store.clearCache();
  await reader.rescan();
  expect(query.detail('example').session.phase).toBe('Planning');
  expect(query.history('example')).toHaveLength(1);
  store.close();
}

async function adapter() {

  const { store, reader, query, home, file } = fixture();
  const dbFile = join(home, 'state_88.sqlite');
  const db = new DatabaseSync(dbFile);
  db.exec("CREATE TABLE threads(id,title,cwd,archived,source,originator); INSERT INTO threads VALUES('example','旧名','D:/Shared',0,'vscode','Codex Desktop')");
  db.exec("INSERT INTO threads VALUES('other','编辑器','D:/Server',0,'vscode','codex_vscode')");
  db.exec("INSERT INTO threads VALUES('terminal','编译','D:/Client',0,'cli','codex_cli_rs')");
  db.close();

  const database = readFileSync(dbFile);
  const other = new DatabaseSync(join(home, 'state_99.sqlite'));
  other.exec('CREATE TABLE unknown(something)');
  other.close();
  writeFileSync(join(home, 'session_index.jsonl'), '{"id":"example","thread_name":"新名"}\n');
  writeFileSync(join(home, 'auth.json'), 'do not read');
  writeFileSync(join(home, 'sessions', 'other.jsonl'), header('not-permitted'));
  const sub = line('session_meta', {
    id: 'child', cwd: 'D:/Shared', source: { subagent: { thread_spawn: { parent_thread_id: 'example' } } },
  });
  writeFileSync(join(home, 'sessions', 'rollout-child.jsonl'), sub);
  writeFileSync(file, header() + message('developer', '不收录') + message('user', '# AGENTS.md instructions for X')
    + message('user', '需求') + line('response_item', { type: 'reasoning', content: '不收录' })
    + line('response_item', { type: 'function_call_output', output: 'GuideController.ts' }));
  await reader.rescan();
  expect(query.detail('example').session.title).toBe('新名');
  expect(query.detail('example').messages).toHaveLength(2);
  expect(query.detail('other').session.source).toBe('VS Code');
  expect(query.detail('terminal').session.source).toBe('命令行');
  expect(query.list(defaultQuery()).total).toBe(3);
  expect(query.list({ ...defaultQuery(), facets: { agent: ['子会话'] } }).sessions[0].parent).toBe('example');
  expect(query.list({ ...defaultQuery(), q: '不收录' }).total).toBe(0);
  expect(query.list({ ...defaultQuery(), q: 'GuideController.ts' }).total).toBe(1);
  expect(readFileSync(dbFile)).toEqual(database);
  expect(reader.diagnostics.join('')).toContain('版本不兼容');
  expect(nativeRow({ id: 'unknown', source: 'vscode' }, false).source).toBe('');
  store.close();
}

test('字节游标覆盖半个汉字、截断、替换、移动归档、清索引和元数据保留', increment);
test('只读版本探测、来源判定、同源合并、子会话和排除项', adapter);

class PageFixture {
  public async request(method: string, params: JsonMap) {

    expect(method).toBe('thread/turns/list');
    expect(params.sortDirection).toBe('asc');
    let item: JsonMap = { type: 'userMessage', content: [{ type: 'text', text: '历史请求' }] };
    let nextCursor = 'second';

    if (params.cursor === 'second') {
      item = { type: 'agentMessage', text: '分页结果' };
      nextCursor = '';
    }

    return { data: [{ items: [item, { type: 'reasoning', content: 'exclude' }], startedAt: 1790000000 }], nextCursor };
  }
}

async function serverPages() {

  const { store, query } = fixture();
  const pages = new NativePages(store);
  const row = nativeRow({ id: 'paged', updatedAt: 1790000000 }, false);
  await pages.index(new PageFixture(), row);
  const result = query.detail(row.id);
  expect(result.messages).toHaveLength(2);
  expect(result.messages[1].text).toBe('分页结果');
  expect(pages.needsHistory(row)).toBe(false);
  expect(pages.needsHistory({ ...row, updated: row.updated + 1 })).toBe(true);
  store.close();
}

test('没有本地记录路径时按服务分页读取，忽略内部事件，未变化时复用索引', serverPages);

function archiveText(text: string) {

  return zstdCompressSync(Buffer.from(text));
}

async function compressedHistory() {

  const { file, reader, home, store, query } = fixture();
  const archive = file + '.zst';
  const first = header() + message('user', '压缩历史');
  const large = line('response_item', { type: 'reasoning', content: '过滤'.repeat(95000) });
  const body = first + large + message('assistant', '正确回复').trimEnd();
  const original = archiveText(body);
  writeFileSync(archive, original);
  writeFileSync(join(home, 'sessions', 'other.jsonl.zst'), archiveText(header('ignored')));

  await reader.rescan();
  expect(reader.bytes).toBe(original.length);
  expect(query.list(defaultQuery()).total).toBe(1);
  const detail = query.detail('example');
  expect(detail.messages).toHaveLength(2);
  expect(detail.messages[0].seq).toBe(Buffer.byteLength(header()));
  expect(detail.messages[1]).toMatchObject({
    text: '正确回复', seq: Buffer.byteLength(first + large), role: 'assistant',
  });
  expect(query.list({ ...defaultQuery(), q: '正确回复' }).sessions[0].anchor).toBe(detail.messages[1].seq);
  expect(readFileSync(archive)).toEqual(original);

  await reader.rescan();
  expect(reader.bytes).toBe(0);
  writeFileSync(archive, original.subarray(0, 9));
  await reader.rescan();
  expect(reader.diagnostics.join('')).toContain('未能读取 1 个文件');
  expect(query.detail('example').messages).toHaveLength(2);

  writeFileSync(archive, archiveText(header() + message('user', '重新压缩')));
  await reader.rescan();
  expect(query.detail('example').messages).toHaveLength(1);
  expect(query.detail('example').messages[0].text).toBe('重新压缩');
  writeFileSync(file, header() + message('user', '优先活动文件'));
  await reader.rescan();
  expect(query.detail('example').messages[0].text).toBe('优先活动文件');
  expect(query.detail('example').session.path).toBe(file);

  const archived = join(home, 'archived_sessions', 'rollout-moved.jsonl.zst');
  renameSync(file, join(home, 'migrated'));
  renameSync(archive, archived);
  await reader.rescan();
  expect(query.detail('example').session.bArchived).toBe(true);
  expect(query.detail('example').messages[0].text).toBe('重新压缩');
  store.close();
}

async function forkOwnership() {

  const { home, reader, store, query } = fixture();
  const parent = '00000000-0000-4000-8000-000000000001';
  const fork = '00000000-0000-4000-8000-000000000002';
  const path = join(home, 'sessions', 'rollout-2026-' + fork + '.jsonl');
  const previous = join(home, 'sessions', 'rollout-2025-' + parent + '.jsonl');
  writeFileSync(previous, header(parent) + message('user', '原始会话'));
  writeFileSync(path, header(fork) + header(parent) + message('user', '分支记录'));
  await reader.rescan();
  expect(query.detail(fork).messages[0].text).toBe('分支记录');
  expect(query.detail(parent).messages[0].text).toBe('原始会话');
  appendFileSync(path, header(parent) + message('assistant', '仅在分支中追加'));
  await reader.rescan();
  expect(query.detail(fork).messages[1].text).toBe('仅在分支中追加');
  expect(query.detail(parent).messages).toHaveLength(1);

  /* 模拟旧版把分支游标和父会话文件指向了同一条记录。 */
  store.sql('UPDATE sync_cursors SET id=? WHERE path=?').run(parent, path);
  store.sql('UPDATE sessions SET path=? WHERE id=?').run(path, parent);
  store.sql('DELETE FROM message_index WHERE id=?').run(fork);
  await reader.rescan();
  expect(query.detail(fork).messages).toHaveLength(2);
  expect(query.detail(parent).messages[0].text).toBe('原始会话');
  await reader.rescan();
  expect(reader.bytes).toBe(0);
  store.close();
}

test('压缩历史支持跨块、末行、检索、损坏保护、热文件优先和归档迁移', compressedHistory);
test('分支沿用首次会话标识，追加回放不覆盖父会话，并能纠正旧索引', forkOwnership);

function cacheHome() {

  const user = join(tmpdir(), 'demo-user');
  const root = join(tmpdir(), 'test-profile');
  const cached = join(root, 'plugins', 'cache', 'codex-hub-local', 'codex-hub', '0.2.0', 'runtime');
  expect(profileDirectory('', cached, user)).toBe(root);
  expect(profileDirectory('', join(root, 'plugins/codex-hub/runtime'), user)).toBe(join(user, '.codex'));
  expect(profileDirectory(user, cached, root)).toBe(user);
}

test('安装缓存中未传递 CODEX_HOME 时仍使用宿主所在的隔离目录', cacheHome);
