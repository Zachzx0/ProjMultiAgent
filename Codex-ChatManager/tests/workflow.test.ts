import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Store } from '../packages/database/store';
import { Queries } from '../packages/database/query';
import { blankSession, defaultQuery } from '../packages/protocol/types';
import { canMove, phases } from '../packages/workflow';

const allowed = new Set([
  'Discussing-Planning', 'Discussing-Abandoned', 'Planning-Executing', 'Planning-Abandoned',
  'Executing-Completed', 'Executing-Abandoned', 'Completed-Planning', 'Completed-Closed',
]);

function change(id: string, phase: string, expectedVersion: number) {

  return { id, phase, expectedVersion, requestId: randomUUID(), reason: '验证' };
}

function matrix() {

  const store = new Store(':memory:', 'synthetic');
  let passed = 0;
  let rejected = 0;

  for (const from of Object.keys(phases)) {
    for (const to of Object.keys(phases)) {
      const id = from + '-' + to;
      store.upsert(blankSession(id), '测试');
      store.transition(change(id, from, 0), 'test');

      const move = store.transition.bind(store, change(id, to, 1), 'test');
      expect(canMove(from, to)).toBe(allowed.has(id));

      if (allowed.has(id)) {
        expect(move().phase).toBe(to);
        passed += 1;
      } else {
        expect(move).toThrow('不允许');
        expect(store.workflow(id).phase).toBe(from);
        rejected += 1;
      }
    }
  }

  expect([passed, rejected]).toEqual([8, 28]);
  store.close();
}

function conflicts() {

  const file = join(mkdtempSync(join(tmpdir(), 'hub-test-')), 'sessions.sqlite');
  const store = new Store(file, 'test');
  const other = new Store(file, 'test');
  store.upsert(blankSession('one'), '测试');
  store.upsert(blankSession('two'), '测试');

  expect(store.workflow('one').phase).toBe('');
  const initial = change('one', 'Discussing', 0);
  const result = store.transition(initial, 'test');
  expect(other.transition(initial, 'test')).toEqual(result);
  expect(other.transition.bind(other, change('one', 'Discussing', 0), 'test')).toThrow('其他窗口');
  expect(other.transition.bind(other, { ...initial, phase: 'Planning' }, 'test')).toThrow('请求标识');
  expect(store.initialize.bind(store, ['two', 'one'], 'Planning', 'sample', 'test')).toThrow('其他窗口');
  expect(store.workflow('two').phase).toBe('');

  const order = ['Planning', 'Executing', 'Completed', 'Planning', 'Executing', 'Completed', 'Closed'];
  let version = 1;

  for (const phase of order) {
    store.transition(change('one', phase, version), 'test');
    version += 1;
  }

  expect(store.transition(initial, 'test')).toEqual(result);
  expect(new Queries(other).history('one')).toHaveLength(8);
  store.close();
  other.close();

  const reopened = new Store(file, 'test');
  expect(reopened.workflow('one')).toMatchObject({ phase: 'Closed', iteration: 2, version: 8 });
  reopened.db.exec("CREATE TRIGGER fail BEFORE INSERT ON session_state_history BEGIN SELECT RAISE(ABORT,'fail'); END;");
  expect(reopened.transition.bind(reopened, change('two', 'Planning', 0), 'test')).toThrow('fail');
  expect(reopened.workflow('two').version).toBe(0);
  reopened.close();
}

function shared() {

  const store = new Store(':memory:', 'synthetic');
  const query = new Queries(store);
  store.assignRoots('workspace', '客户端', ['C:/client', 'C:/Shared']);
  store.assignRoots('workspace', '服务器', ['C:/server', 'C:/shared']);
  store.upsert({ ...blankSession('shared'), cwd: 'C:\\Shared\\source', title: '重复名称' }, '测试');
  store.upsert({ ...blankSession('other'), cwd: 'C:/shared-next', title: '重复名称' }, '测试');
  store.append('shared', { seq: 1, time: 600, role: 'assistant', text: '引导 GuideController.ts' });
  store.append('shared', { seq: 2, time: 900, role: 'tool', text: '命令输出' });
  store.refreshSummary('shared');
  store.transition(change('shared', 'Executing', 0), 'test');
  expect(query.list(defaultQuery()).total).toBe(2);

  for (const name of ['客户端', '服务器']) {
    for (const q of ['引导', 'GuideController.ts', '命令输出', 'shared']) {
      const page = query.list({ ...defaultQuery(), q, facets: { workspace: [name] } });
      expect(page.total).toBe(1);
      expect(page.sessions[0]).toMatchObject({ id: 'shared', phase: 'Executing', lastAt: 600 });
    }
  }

  store.close();
}

test('6 × 6 转移矩阵，同时验证数据库及界面选项', matrix);
test('初始化、重复请求、版本冲突、返工、重启和回滚', conflicts);
test('共享目录按路径边界匹配，命令输出不改消息时间', shared);
