import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, expect } from 'vitest';
import { Maintenance } from '../packages/database/maintenance';
import { Queries } from '../packages/database/query';
import { Organizer } from '../packages/database/organize';
import { Store } from '../packages/database/store';
import { blankSession, defaultQuery } from '../packages/protocol/types';
import { markdown } from '../packages/database/export';

function migration() {

  const base = mkdtempSync(join(tmpdir(), 'hub-restore-'));
  const file = join(base, 'hub.sqlite');
  const old = new Store(file, 'data');
  const id = 'shared';
  old.upsert(blankSession(id), '模拟');
  old.transition({ id, phase: 'Planning', expectedVersion: 0, requestId: 'old', reason: '测试' }, 'test');
  old.db.exec('DROP TABLE hub_identity; DROP TABLE last_message; PRAGMA user_version=1;');
  old.close();
  const current = new Store(file, 'data');
  const maintain = new Maintenance(current, base);
  const editor = new Organizer(current);
  const query = new Queries(current);
  expect(maintain.verify().version).toBe(2);
  editor.edit({ id, tags: ['之前'], alias: '备份', note: '保留' });
  editor.draft(id, '草稿');
  current.append(id, { role: 'assistant', seq: 1, time: 650, text: 'GuideController.ts' });
  const backup = maintain.backup();
  current.transition({ id, phase: 'Executing', expectedVersion: 1, requestId: 'new', reason: '测试' }, 'test');
  editor.edit({ id, archive: 1, tags: ['之后'] });
  const restoration = maintain.restore(backup.name);
  expect(query.detail(id).draft).toBe('草稿');
  expect(query.detail(id).session).toMatchObject({ tags: ['之前'], phase: 'Planning', bArchived: false });
  maintain.restore(restoration.rollback);
  expect(query.detail(id).session).toMatchObject({ tags: ['之后'], phase: 'Executing', bArchived: true });

  const raw = readFileSync(backup.path, 'utf8');
  writeFileSync(backup.path, raw.replace('Planning', 'Closed'));
  expect(maintain.restore.bind(maintain, backup.name)).toThrow('校验失败');
  expect(query.detail(id).session.phase).toBe('Executing');
  current.db.exec("INSERT INTO message_fts(message_fts) VALUES('delete-all')");
  expect(maintain.verify.bind(maintain)).toThrow();
  expect(maintain.repair().rebuilt).toBe(true);
  const found = query.list({ ...defaultQuery(), q: 'GuideController.ts', facets: { archive: ['已归档'] } });
  expect(found.total).toBe(1);
  expect(query.history(id)).toHaveLength(2);
  current.db.exec('PRAGMA user_version=999');
  current.close();
  expect(openFuture.bind(null, file)).toThrow('更新版本');
}

function openFuture(file: string) {

  new Store(file, 'data').close();
}

function exportPrivacy() {

  const store = new Store(':memory:', 'test');
  const id = 'example';
  store.upsert(blankSession(id), '模拟');
  store.append(id, { role: 'tool', text: 'token=testing-value\n```\n<r>', time: Date.now(), seq: 10 });
  const preview = markdown(store, id, 0, 10, false);
  expect(preview.riskCount).toBe(1);
  expect(preview.markdown).not.toContain('testing-value');
  expect(preview.markdown).toContain('````');
  expect(markdown(store, id, 0, 10, true).markdown).toContain('testing-value');
  store.close();
}

test('结构升级、备份、恢复、回滚、篡改检测、全文索引修复和拒绝新版本', migration);
test('Markdown 预览遮盖敏感片段，工具输出用独立代码块保护', exportPrivacy);
