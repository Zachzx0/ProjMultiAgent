import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { TestProvider } from './provider.mjs';
import { api, launch, shutdown } from './service.mjs';

await mkdir('.sandbox', { recursive: true });
const home = await mkdtemp(resolve('.sandbox/run-'));
const workspace = join(home, 'Shared');
await mkdir(workspace);
const provider = new TestProvider();
await provider.start(home);
const env = { CODEX_HOME: home, CODEX_HUB_DATA: join(home, 'separate-hub') };
let running = await launch(false, env);

async function call(name, args = {}) {

  const response = await api(running.url, name, args);
  const data = await response.json();
  assert.ok(response.ok, name + ' ' + JSON.stringify(data));
  return data;
}

async function reached(id, key, expected) {

  let status;
  const deadline = Date.now() + 12000;

  do {
    status = await call('local_state', { id });

    if (status[key] === expected) {
      break;
    }

    await delay(100);
  } while (Date.now() < deadline);

  assert.equal(status[key], expected, key + ' ' + status.runtime + ' ' + status.issue + ' ' + provider.requests);
  return status;
}

try {
  const request = { cwd: workspace, title: '共享会话', requestId: randomUUID() };
  const session = await call('local_new', request);
  const { id } = session;
  assert.equal(session.phase, 'Discussing');
  assert.equal(session.iteration, 1);
  assert.equal((await call('local_new', request)).id, id);
  const caps = await call('local_caps', { id });
  console.log('New thread and capabilities', caps.models.length, caps.bPlan);
  const message = { id, requestId: randomUUID(), message: provider.marker, mode: 'start' };
  provider.latency = 900;
  await call('local_send', message);
  await call('local_send', message);
  const first = await reached(id, 'output', '已读取 ' + provider.marker);
  const expectedTurnId = first.turnId;
  assert.ok(expectedTurnId);
  const queue = { id, expectedTurnId, requestId: randomUUID(), message: '排队内容', mode: 'queue' };
  await call('local_send', queue);
  const queued = await call('local_state', { id });
  assert.equal(queued.queue.length, 1);
  await call('local_cancel', { id, key: queue.requestId });
  assert.equal((await call('local_state', { id })).queue.length, 0);
  await reached(id, 'runtime', 'idle');
  assert.equal(provider.requests, 1);
  console.log('Stream, duplicate suppression and cancel passed');

  provider.latency = 0;
  provider.bApproval = true;
  await call('local_send', { ...message, requestId: randomUUID(), message: '模拟审批' });
  const approval = await reached(id, 'runtime', 'approval');
  assert.match(approval.prompts[0].detail, /Hub-test-only/);
  const answer = { id, key: approval.prompts[0].key, bAccept: false };
  await call('local_answer', answer);
  assert.equal((await api(running.url, 'local_answer', answer)).status, 400);
  await reached(id, 'runtime', 'idle');
  console.log('Manual decline and stale answer passed');

  provider.latency = 450;
  await call('local_send', { ...message, requestId: randomUUID(), message: '开始排队' });
  const active = await reached(id, 'runtime', 'running');
  const before = provider.requests;
  await call('local_send', { ...queue, expectedTurnId: active.turnId, requestId: randomUUID() });
  await reached(id, 'runtime', 'idle');
  assert.ok(provider.requests >= before + 1);
  console.log('Queue drained', provider.requests);

  await call('hub_sync');
  const history = await call('get_session', { id });
  assert.equal(history.session.phase, 'Discussing');
  assert.match(JSON.stringify(history.messages), /排队内容/);
  const other = await launch(false, env);

  try {
    const response = await api(other.url, 'local_send', { ...message, requestId: randomUUID() });
    assert.equal(response.status, 400);
    assert.equal((await (await api(other.url, 'local_state', { id })).json()).bOwned, false);
  } finally {
    await shutdown(other.child);
  }

  const count = provider.requests;
  console.log('Reopen original Hub with ID unchanged');
  await shutdown(running.child);
  running = await launch(false, env);
  await reached(id, 'bRecoverable', true);
  assert.equal((await call('local_resume', { id, requestId: randomUUID() })).id, id);
  await call('local_send', message);
  assert.equal(provider.requests, count);
  provider.latency = 0;
  provider.bRecovered = false;
  await call('local_send', { ...message, message: '回忆之前的口令', requestId: randomUUID() });
  await reached(id, 'runtime', 'idle');
  assert.ok(provider.bRecovered);
  assert.equal(provider.requests, count + 1);
  console.log('Restart, same thread, same history and no replay passed');

  const branch = await call('local_new', { cwd: workspace, fork: id, title: '手动创建的分支', requestId: randomUUID() });
  assert.notEqual(branch.id, id);
  assert.equal(branch.phase, 'Discussing');
  provider.latency = 800;
  await call('local_send', { ...message, requestId: randomUUID(), message: '允许追加的测试' });
  const steering = await reached(id, 'runtime', 'running');
  const steer = { ...message, mode: 'steer', requestId: randomUUID(), message: '追加一次', expectedTurnId: steering.turnId };
  const wrong = { ...steer, requestId: randomUUID(), expectedTurnId: 'stale-turn' };
  assert.equal((await api(running.url, 'local_send', wrong)).status, 400);
  await call('local_send', steer);
  await reached(id, 'runtime', 'idle');
  console.log('Explicit fork, in-turn steer and rejected stale turn passed');

  provider.latency = 2000;
  await call('local_send', { ...message, requestId: randomUUID() });
  // 收到本轮首段回复后再验证中断，避免仅凭本地提交状态判断服务已经开始执行。
  const turn = await reached(id, 'output', '已读取 ' + provider.marker);
  assert.equal(turn.runtime, 'running');
  await call('local_stop', { id, expectedTurnId: turn.turnId });
  await reached(id, 'runtime', 'terminated');
  console.log('Interrupted successfully');
} finally {
  await shutdown(running.child);
  provider.close();
}
