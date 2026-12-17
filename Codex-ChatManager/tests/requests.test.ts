import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { executionSpecs } from '../apps/server/execution';
import { turnPermissions } from '../packages/codex-client/capabilities';
import { Requests } from '../packages/codex-client/requests';
import type { JsonMap } from '../packages/codex-client/rpc';

function permissionModes() {

  const input = { id: 'test', requestId: randomUUID(), message: 'test', mode: 'start' };
  const schema = executionSpecs.local_send;

  for (const [permission, approvalPolicy, type] of [
    ['read', 'on-request', 'readOnly'],
    ['write', 'on-request', 'workspaceWrite'],
    ['restricted', 'untrusted', 'workspaceWrite'],
    ['full', 'never', 'dangerFullAccess'],
  ]) {
    const request = schema.parse({ ...input, permission });
    expect(turnPermissions(request)).toMatchObject({ approvalPolicy, sandboxPolicy: { type } });
  }

  expect(schema.safeParse({ ...input, permission: 'invalid' }).success).toBe(false);
  expect(turnPermissions(schema.parse(input)).sandboxPolicy).toMatchObject({ type: 'readOnly' });
  expect(turnPermissions(schema.parse({ ...input, bWrite: true })).sandboxPolicy).toMatchObject({ type: 'workspaceWrite' });
}

test('审批权限映射与旧版默认值', permissionModes);

class Replies {
  public values: JsonMap[] = [];

  public answer(id: unknown, result: JsonMap) {

    this.values.push({ id, result });
  }

  public refuse(id: unknown) {

    this.values.push({ id, error: 'unsupported' });
  }
}

function requestRouting() {

  const transport = new Replies();
  const requests = new Requests(transport);
  const data = { questions: [{ id: 'color', question: '选择颜色', options: [{ label: '蓝' }] }] };
  requests.receive({ id: 14, method: 'item/tool/requestUserInput' }, data, '');
  requests.receive({ id: 15, method: 'item/fileChange/requestApproval' }, { reason: '测试' }, '+ 变更');
  const [ask, approve] = requests.list();
  expect(ask.questions[0].choices).toEqual(['蓝']);
  expect(approve.detail).toContain('+ 变更');
  expect(requests.resolve.bind(requests, ask.key, true, {})).toThrow('请填写');
  requests.resolve(approve.key, false, {});
  requests.resolve(ask.key, true, { color: '蓝' });
  expect(transport.values).toEqual([
    { id: 15, result: { decision: 'decline' } },
    { id: 14, result: { answers: { color: { answers: ['蓝'] } } } },
  ]);
  expect(requests.resolve.bind(requests, ask.key, true, { color: '蓝' })).toThrow('失效');
  requests.receive({ id: 16, method: 'unknown' }, {}, '');
  expect(transport.values[2]).toEqual({ id: 16, error: 'unsupported' });
}

test('回答问题、拒绝文件变更、过期审批和未知请求按请求标识隔离', requestRouting);
