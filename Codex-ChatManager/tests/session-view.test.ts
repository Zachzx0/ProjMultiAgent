import { test, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Queries } from '../packages/database/query';
import { Store } from '../packages/database/store';
import { blankSession, defaultQuery, SESSION_FILTERS } from '../packages/protocol/types';
import { toolSpecs } from '../packages/protocol/tools';
import { syncActivity } from '../packages/session-reader/activity';
import { syncProjects } from '../packages/session-reader/projects';

function projectFilters() {

  const store = new Store(':memory:', 'projects');
  const queries = new Queries(store);
  const home = mkdtempSync(join(tmpdir(), 'hub-projects-'));
  const folder = 'D:/Studio/Game';
  const temporary = 'C:/Users/test/Documents/Codex/2026-09-02/new-chat';
  writeFileSync(join(home, '.codex-global-state.json'), JSON.stringify({
    'local-projects': { game: { rootPaths: [folder] } },
    'thread-project-assignments': { moved: { projectKind: 'local', projectId: 'game' } },
    'projectless-thread-ids': ['outside'],
  }));
  const notes: string[] = [];
  syncProjects(home, store, notes);
  expect(notes).toEqual([]);
  store.assignRoots('workspace', 'VS Code · Game · 4089fd', ['d:\\STUDIO\\game']);

  store.upsert({ ...blankSession('first'), cwd: temporary }, '测试');
  store.upsert({ ...blankSession('second'), cwd: temporary.replace('09-02', '09-03') }, '测试');
  store.upsert({ ...blankSession('outside'), cwd: folder }, '测试');
  store.upsert({ ...blankSession('nested'), cwd: 'd:/studio/game/src' }, '测试');
  store.upsert({ ...blankSession('moved'), cwd: temporary }, '测试');
  store.upsert(blankSession('empty'), '测试');

  expect(queries.catalog().facets.mainWorkspace).toEqual([folder, '无工作区']);
  expect(queries.list({ ...defaultQuery(), facets: { mainWorkspace: ['无工作区'] } }).total).toBe(4);
  expect(queries.detail('moved').session).toMatchObject({ mainWorkspace: folder, cwd: temporary });
  expect(queries.detail('nested').session.mainWorkspace).toBe(folder);
  store.close();
}

test('无项目会话合并筛选，VS Code 和桌面端的相同项目共用一个路径', projectFilters);

function multiRootFilters() {

  const store = new Store(':memory:', 'multi-root');
  const queries = new Queries(store);
  store.assignRoots('workspace', 'VS Code · Untitled (Workspace) · 7c34bc', ['D:/Master', 'D:/Shared']);
  store.assignRoots('workspace', 'VS Code · Untitled (Workspace) · d4e802', ['D:/Weekly', 'd:/shared']);
  store.upsert({ ...blankSession('master'), cwd: 'D:/Master/src' }, '测试');
  store.upsert({ ...blankSession('weekly'), cwd: 'D:/Weekly' }, '测试');
  store.upsert({ ...blankSession('shared'), cwd: 'D:/Shared' }, '测试');
  store.upsert({ ...blankSession('nested'), cwd: 'd:/SHARED/lib' }, '测试');

  expect(queries.catalog().facets.mainWorkspace).toEqual(['D:/Shared', 'D:/Weekly', 'D:\\master']);
  expect(queries.list({ ...defaultQuery(), facets: { mainWorkspace: ['D:/Shared'] } }).total).toBe(2);
  expect(queries.detail('master').session.mainWorkspace).toBe('D:\\master');
  store.close();
}

test('VS Code 多目录工作区按所属根路径筛选，共用目录只显示一次', multiRootFilters);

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
