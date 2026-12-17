import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema,
  type CallToolRequest, type ReadResourceRequest, type Tool, type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { version } from '../../plugins/codex-hub/plugin.json';
import { z } from 'zod';
import { descriptions, READ_TOOLS, toolSpecs } from '../../packages/protocol/tools';
import { Hub, failure } from './hub';
import { options } from './options';
import { executionSpecs } from './execution';
import { WebService } from './web';
import { openWindow } from './window';

const windowSpec = z.strictObject({ id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,191}$/).optional() });
const panelSpecs = { ...executionSpecs, local_window: windowSpec };
const resourceUri = 'ui://codex-hub/sessions.html';
const resource = {
  uri: resourceUri,
  name: 'Codex Hub',
  mimeType: 'text/html;profile=mcp-app',
};

const noArguments = { type: 'object', properties: {}, additionalProperties: false } as const;
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const baseTools: Tool[] = [
  { name: 'hub_health', description: '检查本地 Codex Hub 服务和版本。', inputSchema: noArguments, annotations: readOnly },
  {
    name: 'open_hub_window', title: 'Codex Hub 独立窗口',
    description: '用户要求打开 Codex Hub 时，打开本机独立窗口。只显示 Hub 的输入区。', inputSchema: noArguments,
    annotations: { ...readOnly, readOnlyHint: false },
  },
  {
    name: 'open_hub', title: 'Codex Hub', description: '用户明确要求在宿主内嵌面板中打开 Codex Hub。', inputSchema: noArguments,
    annotations: readOnly,
    _meta: {
      ui: { resourceUri },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
    },
  },
];

function listResources() {

  return { resources: [resource] };
}

function readResource(request: ReadResourceRequest) {

  if (request.params.uri !== resourceUri) {
    throw new Error('无法读取未知资源');
  }

  const text = readFileSync(join(__dirname, 'index.html'), 'utf8');
  return { contents: [{ ...resource, text, _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } } }] };
}

function listTools() {

  const tools = [...baseTools];

  for (const [name, schema] of Object.entries({ ...toolSpecs, ...panelSpecs })) {
    if (name === 'hub_clear') {
      continue;
    }

    const definition = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' });
    const bRead = READ_TOOLS.has(name) || ['hub_detail', 'local_state', 'local_caps'].includes(name);
    const bExecute = ['local_new', 'local_resume', 'local_send', 'local_answer'].includes(name);
    const tool: Tool = {
      name, description: descriptions[name] ?? 'Codex Hub 界面操作',
      inputSchema: { ...definition, type: 'object' } as Tool['inputSchema'],
      annotations: { readOnlyHint: bRead, destructiveHint: bExecute || name === 'local_stop', openWorldHint: bExecute },
    };

    if (!Object.hasOwn(descriptions, name)) {
      tool._meta = { ui: { visibility: ['app'] } };
    }

    tools.push(tool);
  }

  return { tools };
}

class Plugin {
  private hub?: Hub;

  private service?: WebService;

  private address?: Promise<string>;

  private bOpening = false;

  private bListening = false;

  private url = '';

  public async call(request: CallToolRequest): Promise<CallToolResult> {

    const { name } = request.params;
    const input = request.params.arguments ?? {};
    let bError = false;
    let data: unknown;

    try {
      if (name === 'hub_health' || name === 'open_hub') {
        z.strictObject({}).parse(input);
        data = { service: 'codex-hub', version, ok: true, source: options(false).source };
      } else if (name === 'hub_clear') {
        throw new Error('仅支持网页端清理');
      } else {
        if (!this.hub) {
          this.hub = new Hub(options(process.argv.includes('--demo')));
        }

        await Promise.race([this.hub.start(), delay(1200, undefined, { ref: false })]);

        if (name === 'open_hub_window') {
          z.strictObject({}).parse(input);
          data = await this.panel(this.hub, 'local_window', {});
        } else if (Object.hasOwn(panelSpecs, name)) {
          data = await this.panel(this.hub, name, input);
        } else {
          data = await this.hub.call(name, input, 'MCP');
        }
      }
    } catch (error) {
      bError = true;
      data = failure(error);
    }

    let text = '已返回界面数据';

    if (!Object.hasOwn(panelSpecs, name)) {
      text = JSON.stringify(data);
    }

    return { isError: bError, content: [{ type: 'text', text }], structuredContent: data as Record<string, unknown> };
  }

  public async close() {

    if (this.service) {
      await this.service.close();
      this.bListening = false;
    } else if (this.hub) {
      await this.hub.close();
    }
  }

  private async localAddress(service: WebService) {

    if (this.bListening) {
      return this.url;
    }

    if (!this.bOpening) {
      this.bOpening = true;
      this.address = service.listen(0);
    }

    try {
      if (!this.address) {
        throw new Error('本机窗口尚未就绪');
      }

      this.url = await this.address;
      this.bListening = true;
    } finally {
      this.bOpening = false;
    }

    return this.url;
  }

  private async panel(hub: Hub, name: string, input: Record<string, unknown>) {

    if (!this.service) {
      this.service = new WebService(hub);
    }

    let data: unknown;

    if (name === 'local_window') {
      const { id } = windowSpec.parse(input);

      if (id) {
        hub.store.requireSession(id);
      }

      const url = await this.localAddress(this.service);
      await openWindow(url, id);
      data = { opened: true };
    } else {
      data = await this.service.execution.call(name, input);
    }

    return data;
  }
}

export async function serveMcp() {

  const plugin = new Plugin();
  const server = new Server({ name: 'codex-hub', version }, { capabilities: { resources: {}, tools: {} } });
  server.setRequestHandler(ListResourcesRequestSchema, listResources);
  server.setRequestHandler(ReadResourceRequestSchema, readResource);
  server.setRequestHandler(ListToolsRequestSchema, listTools);
  server.setRequestHandler(CallToolRequestSchema, plugin.call.bind(plugin));
  server.onclose = plugin.close.bind(plugin);
  await server.connect(new StdioServerTransport());
}
