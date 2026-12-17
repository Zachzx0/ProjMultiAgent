import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export class TestProvider {
  marker = 'HubTest-' + randomUUID();

  requests = 0;

  bRecovered = false;

  bSawImage = false;

  bSawFollowup = false;

  bApproval = false;

  latency = 0;

  server = createServer(this.respond.bind(this));

  async start(home) {

    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    const { port } = this.server.address();
    const config = [
      'model = "gpt-5"',
      'model_provider = "testlocal"',
      'approval_policy = "on-request"',
      'sandbox_mode = "read-only"',
      '[model_providers.testlocal]',
      'name = "Local synthetic response"',
      'wire_api = "responses"',
      'base_url = "http://127.0.0.1:' + port + '/v1"',
      'request_max_retries = 0',
      'stream_max_retries = 0',
      '[analytics]',
      'enabled = false',
      '[features]',
      'plugins = false',
    ];
    await writeFile(join(home, 'config.toml'), config.join('\n') + '\n', { flag: 'wx' });
  }

  async respond(request, response) {

    if (!request.url.endsWith('/responses')) {
      response.writeHead(404).end();
    } else {
      await this.respondToModel(request, response);
    }
  }

  async respondToModel(request, response) {

    const buffers = [];

    for await (const chunk of request) {
      buffers.push(chunk);
    }

    const input = Buffer.concat(buffers).toString('utf8');
    this.requests += 1;
    this.bSawImage = input.includes('"input_image"') && input.includes('data:image/');
    this.bSawFollowup = input.includes('Hub-continue');
    const id = 'resp_' + this.requests;
    const bFound = input.includes(this.marker);
    const output = bFound ? '已读取 ' + this.marker : '未找到标记';

    if (this.requests > 1) {
      this.bRecovered = bFound;
    }

    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' });
    this.send(response, { type: 'response.created', response: { id, status: 'in_progress' } });
    let item = { id: 'msg_' + id, type: 'message', role: 'assistant', content: [{ type: 'output_text', text: output }] };

    if (this.bApproval) {
      this.bApproval = false;
      item = {
        type: 'function_call', name: 'exec_command', call_id: 'call_' + id, id: 'fc_' + id,
        arguments: JSON.stringify({
          cmd: 'Write-Output "Hub-test-only"', sandbox_permissions: 'require_escalated',
          justification: '隔离工程中的审批归属测试，仅拒绝',
        }),
      };
    } else {
      this.send(response, { type: 'response.output_item.added', item: { ...item, content: [] }, output_index: 0 });
      this.send(response, { type: 'response.output_text.delta', item_id: item.id, output_index: 0, delta: output });
    }

    if (this.latency) {
      await delay(this.latency);
    }

    this.send(response, { type: 'response.output_item.done', item, output_index: 0 });
    this.send(response, {
      type: 'response.completed', response: { id, status: 'completed', output: [item],
        usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } },
    });
    response.end();
  }

  send(response, event) {

    response.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
  }

  close() {

    this.server.closeAllConnections();
    this.server.close();
  }
}
