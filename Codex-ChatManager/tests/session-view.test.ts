import { test, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Queries } from '../packages/database/query';
import { Store } from '../packages/database/store';
import { blankSession, defaultQuery, SESSION_FILTERS } from '../packages/protocol/types';
import { toolSpecs } from '../packages/protocol/tools';
import { syncActivity } from '../packages/session-reader/activity';

function viewFilters() {

  const store = new Store(':memory:', 'filters');
  const queries = new Queries(store);
  const start = new Date('2026-12-01T00:00:00').getTime();
  const next = new Date('2026-12-02T00:00:00').getTime();
  const end = new Date('2026-12-03T00:00:00').getTime();
  store.assignRoots('workspace', 'Studio', ['D:/Studio']);
  store.assignRoots('workspace', 'Mobile', ['D:/Studio/Client', 'D:/Studio/Shared']);
  store.assignRoots('workspace', 'Backend', ['D:/Studio/Shared']);
  store.upsert({ ...blankSession('one'), cwd: 'D:/Studio/Client/Game', created: start, source: 'VS Code', repo: 'test/game' }, '测试');
  store.upsert({ ...blankSession('two'), cwd: 'D:/Studio/Shared', created: next }, '测试');
  store.upsert({ ...blankSession('three'), cwd: 'D:/Studio/Client-next', created: next - 1 }, '测试');
  store.upsert(blankSession('unknown'), '测试');
  store.append('one', { role: 'user', seq: 1, time: next, text: '开始' });
  store.append('one', { role: 'assistant', seq: 2, time: end - 1, text: '完成' });
  store.append('one', { role: 'tool', seq: 3, time: end + 100, text: '命令结果' });
  store.refreshSummary('one');
  store.append('two', { role: 'user', seq: 1, time: end, text: '边界' });
  store.refreshSummary('two');
  store.sql("INSERT INTO activity VALUES('one','terminated',100,'')").run();
  const facets = { mainWorkspace: ['Mobile'], repo: ['test/game'], source: ['VS Code'], phase: [''], runtime: ['terminated'] };
  const query = toolSpecs.list_sessions.parse({ createdSince: start, createdUntil: next, since: next, until: end, facets });
  expect(Object.keys(SESSION_FILTERS)).toEqual(Object.keys(facets));
  expect(queries.list(query).sessions[0]).toMatchObject({ id: 'one', mainWorkspace: 'Mobile', lastAt: end - 1 });
  expect(queries.list({ ...query, createdSince: next })).toHaveProperty('total', 0);
  expect(queries.list({ ...defaultQuery(), createdUntil: next }).total).toBe(2);
  expect(queries.list({ ...defaultQuery(), until: end }).total).toBe(1);
  expect(queries.detail('two').session.mainWorkspace).toBe('D:/Studio/Shared');
  expect(queries.detail('three').session.mainWorkspace).toBe('Studio');
  expect(queries.list({ ...defaultQuery(), facets: { workspace: ['Backend'] } }).total).toBe(1);
  store.close();
}

function activity() {

  const home = mkdtempSync(join(tmpdir(), 'hub-status-'));
  const store = new Store(':memory:', 'activity');
  const queries = new Queries(store);
  const history = new DatabaseSync(join(home, 'thread_history_1.sqlite'));
  history.exec('CREATE TABLE thread_turns(thread_id,rollout_ordinal,status,started_at,completed_at)');
  const insert = history.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?)');
  const now = Math.floor(Date.now() / 1000);
  const statuses = ['completed', 'interrupted', 'failed', 'inProgress', 'waiting'];

  for (const name of [...statuses, 'stale', 'owned']) {
    store.upsert(blankSession(name), '测试');
    insert.run(name, 1, 'failed', now - 1200, now - 1000);
    const start = name === 'stale' ? now - 900 : now;
    const status = name === 'stale' ? 'inProgress' : name;
    insert.run(name, 2, status, start, null);
  }

  insert.run('owned', 3, 'interrupted', now, now);
  store.sql("INSERT INTO activity VALUES('owned','approval',1,'test-window')").run();
  history.close();
  expect(syncActivity(home, store)).toBe(0);
  expect(queries.detail('completed').session.runtime).toBe('idle');
  expect(queries.detail('interrupted').session.runtime).toBe('terminated');
  expect(queries.detail('failed').session.runtime).toBe('error');
  expect(queries.detail('inProgress').session.runtime).toBe('running');
  expect(queries.detail('waiting').session.runtime).toBe('unknown');
  expect(queries.detail('stale').session.runtime).toBe('unknown');
  expect(queries.detail('owned').session.runtime).toBe('approval');
  store.close();
}

test('主工作区按最长目录边界识别，创建时间与最新消息独立且可与五组条件组合', viewFilters);
test('只读获取末轮状态，跳过旧运行记录并保留 Hub 实时审批', activity);
