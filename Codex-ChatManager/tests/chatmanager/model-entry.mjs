import { strict as assert } from 'node:assert';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TestProvider } from '../provider.mjs';
import { fixture, openView, panel } from './fixture.mjs';
import { connectNative } from './native.mjs';

const { root, home, alpha } = await fixture();
const operations = [
  {}, { op: 'grant', path: alpha }, { op: 'scope' }, { op: 'decide', result: 'confirm' },
  { op: 'query', kind: 'history' }, { op: 'context', kind: 'list' }, { op: 'change', action: 'confirm' },
];

class ModelProbe extends TestProvider {
  bOfferedOpen = false;

  bOfferedPanel = false;

  bSawPrivateData = false;

  bOpened = false;

  rejections = 0;

  async start(profile) {

    await super.start(profile);
    const file = join(profile, 'config.toml');
    const config = (await readFile(file, 'utf8')).replace('plugins = false', 'plugins = true');
    await writeFile(file, config);
  }

  async respondToModel(request, response) {

    const chunks = [];

    for await (const chunk of request) {
      chunks.push(chunk);
    }

    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    this.inspect(data);
    const params = operations[this.requests];
    this.requests += 1;
    const id = 'resp_' + this.requests;
    let item;

    if (params) {
      item = {
        type: 'function_call', namespace: 'mcp__chatmanager', name: 'open_chatmanager',
        call_id: 'call_' + id, id: 'fc_' + id, arguments: JSON.stringify(params),
      };
    } else {
      item = {
        type: 'message', id: 'msg_' + id, role: 'assistant',
        content: [{ type: 'output_text', text: '本机权限检查结束。' }],
      };
    }

    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' });
    this.send(response, { type: 'response.created', response: { id, status: 'in_progress' } });
    this.send(response, { type: 'response.output_item.done', item, output_index: 0 });
    this.send(response, {
      type: 'response.completed',
      response: { id, status: 'completed', output: [item], usage: { input_tokens: 8, output_tokens: 6, total_tokens: 14 } },
    });
    response.end();
  }

  inspect(data) {

    const tools = JSON.stringify(data.tools);
    const input = JSON.stringify(data.input);

    if (tools.includes('open_chatmanager')) {
      this.bOfferedOpen = true;
    }

    if (tools.includes('chatmanager_panel')) {
      this.bOfferedPanel = true;
    }

    if (input.includes('chatmanager/view')) {
      this.bSawPrivateData = true;
    }

    for (const item of data.input) {
      if (item.type !== 'function_call_output') {
        continue;
      }

      const payload = JSON.stringify(item.output);

      if (payload.includes('已打开 ChatManager')) {
        this.bOpened = true;
      }

      if (item.call_id === 'call_resp_' + this.requests) {
        if (payload.includes('请求格式不正确')) {
          this.rejections += 1;
        }
      }
    }
  }
}

async function checkPublicTool(client, provider) {

  const { rpc, threadId } = client;
  const input = [{ type: 'text', text: '检查本地测试插件的公开入口。' }];
  await rpc.request('turn/start', { threadId, input });
  const deadline = Date.now() + 20000;

  while (provider.requests <= operations.length) {
    if (Date.now() >= deadline) {
      break;
    }

    await delay(200);
  }

  console.log('Local mock requests', provider.requests, 'public', provider.bOfferedOpen,
    'panel', provider.bOfferedPanel, 'private metadata', provider.bSawPrivateData,
    'open result', provider.bOpened, 'rejections', provider.rejections);
  assert.equal(provider.requests, operations.length + 1);
  assert.ok(provider.bOfferedOpen);
  assert.equal(provider.bOfferedPanel, false);
  assert.equal(provider.bSawPrivateData, false);
  assert.equal(provider.bOpened, true);
  assert.equal(provider.rejections, operations.length - 1);
  const view = await openView(client);
  const catalog = await panel(client, view, { op: 'catalog' });
  assert.equal(catalog.projects.length, 0);
  await panel(client, view, { op: 'close' });
  console.log('PASS native model tool visibility, private result metadata, and no user decision');
}

assert.ok(!process.argv.includes('--default'));
const provider = new ModelProbe();

try {
  const client = await connectNative(root, alpha, home, provider);

  try {
    await checkPublicTool(client, provider);
  } finally {
    await client.close();
  }
} finally {
  provider.close();
}
