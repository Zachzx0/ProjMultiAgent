import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CodexRpc } from '../packages/codex-client/rpc.ts';
import { TestProvider } from './provider.mjs';

const home = await mkdtemp(resolve('.sandbox/local-'));
const cwd = join(home, 'Shared');
await mkdir(cwd);
const binary = process.env.HUB_CODEX_BIN || 'codex.exe';
const editor = process.env.HUB_EDITOR_BIN || binary;
const provider = new TestProvider();
await provider.start(home);

class Client {
  rpc;

  completed = Promise.withResolvers();

  approvals = 0;

  pending = Promise.withResolvers();

  constructor(executable) {

    this.rpc = new CodexRpc(executable, home, cwd);
    this.rpc.on('message', this.observe.bind(this));
  }

  observe(event) {

    if (event.method === 'turn/completed') {
      this.completed.resolve(event.params.turn);
      this.pending.resolve(null);
    } else if (event.method === 'item/commandExecution/requestApproval') {
      this.approvals += 1;
      this.pending.resolve(event);
    } else if (event.id !== undefined) {
      this.rpc.refuse(event.id);
    }
  }

  async send(threadId, text) {

    this.completed = Promise.withResolvers();
    this.pending = Promise.withResolvers();
    const input = [{ type: 'text', text, text_elements: [] }];
    const { turn } = await this.rpc.request('turn/start', { threadId, input });
    return turn.id;
  }
}

const first = new Client(editor);
const second = new Client(binary);
const third = new Client(editor);
const deadline = setTimeout(failTest, 45000);

function failTest() {

  throw new Error('超时，收到的模拟请求数 ' + provider.requests);
}

try {
  const [left, right] = await Promise.all([first.rpc.initialize('hub_fixture_a'), second.rpc.initialize('codex_hub')]);
  console.log('Clients', left.userAgent, right.userAgent);
  const original = await first.rpc.request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'on-request' });
  assert.equal(original.modelProvider, 'testlocal');
  const threadId = original.thread.id;
  await first.send(threadId, provider.marker);
  const originalTurn = await first.completed.promise;
  console.log('local provider', provider.requests, originalTurn.status);
  assert.equal(originalTurn.status, 'completed');

  provider.bApproval = true;
  const expectedTurnId = await first.send(threadId, '执行本机模拟审批测试');
  const approval = await first.pending.promise;
  console.log('approval seen', Boolean(approval));

  if (approval) {
    try {
      const { thread } = await second.rpc.request('thread/read', { threadId, includeTurns: false });
      console.log('other client status', thread.status);
      const input = [{ type: 'text', text: 'test', text_elements: [] }];
      await assert.rejects(second.rpc.request('turn/steer', { threadId, expectedTurnId, input }));
      console.log('external steer rejected');
      assert.equal(second.approvals, 0);
    } finally {
      first.rpc.answer(approval.id, { decision: 'decline' });
    }
  }

  await first.completed.promise;
  await first.rpc.close();
  const resumed = await second.rpc.request('thread/resume', { threadId });
  assert.equal(resumed.thread.id, threadId);
  assert.ok(JSON.stringify(resumed.thread.turns).includes(provider.marker));
  provider.bRecovered = false;
  await second.send(threadId, '请回忆第一轮的测试标记');
  const continued = await second.completed.promise;
  assert.equal(continued.status, 'completed');
  assert.equal(provider.bRecovered, true);
  await second.rpc.close();

  await third.rpc.initialize('hub_fixture_a');
  const { thread } = await third.rpc.request('thread/read', { threadId, includeTurns: true });
  assert.ok(JSON.stringify(thread.turns).includes('请回忆第一轮'));
  console.log('same ID, new client saw original marker, re-open read back', thread.turns.length);
  console.log('approval counts', first.approvals, second.approvals);
  assert.equal(first.approvals, 1);
  assert.equal(second.approvals, 0);
} finally {
  clearTimeout(deadline);
  await Promise.all([first.rpc.close(), second.rpc.close(), third.rpc.close()]);
  provider.close();
}
