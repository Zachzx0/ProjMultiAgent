import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema,
  type CallToolRequest, type CallToolResult, type ReadResourceRequest, type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Channel } from '../../../packages/chatmanager/channel';
import {
  DESKTOP, VERSION, parseDesktopCommand, errorText, idSchema, type View,
} from '../../../packages/chatmanager/protocol';

const resource = {
  uri: 'ui://chatmanager/workspace.html',
  name: 'ChatManager',
  mimeType: 'text/html;profile=mcp-app',
};
const uiOnly = { visibility: ['app'] };
const panelInput = z.strictObject({ view: idSchema, input: z.record(z.string(), z.unknown()) });
const tools: Tool[] = [
  {
    name: 'open_chatmanager',
    title: 'ChatManager',
    description: '在当前应用中打开 ChatManager 项目面板。只打开界面，不授权目录、不发送消息、不确认任务。',
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      ui: { resourceUri: resource.uri },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
    },
  },
  {
    name: 'chatmanager_panel',
    description: '仅供已打开的 ChatManager 面板访问已连接项目的本机需求与会话。',
    inputSchema: {
      type: 'object', properties: { view: { type: 'string' }, input: { type: 'object' } },
      required: ['view', 'input'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    _meta: { ui: uiOnly, 'openai/visibility': 'private', 'openai/widgetAccessible': true },
  },
];

function listTools() {

  return { tools };
}

function listResources() {

  return { resources: [resource] };
}

function readResource(request: ReadResourceRequest) {

  if (request.params.uri !== resource.uri) {
    throw new Error('未知的面板。');
  }

  const text = readFileSync(join(__dirname, 'index.html'), 'utf8');
  const ui = { csp: { connectDomains: [], resourceDomains: [] } };
  // 对话中优先显示内嵌卡片。侧栏等固定入口仍由宿主决定显示方式。
  const display = { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'inline' };
  return { contents: [{ ...resource, text, _meta: { ui, 'openai/ui': display } }] };
}

class Panel {
  public expires = Date.now() + 90000;

  private channel?: Channel;

  private bOpening = false;

  private bConnected = false;

  private bClosed = false;

  private bHidden = false;

  public async run(input: Record<string, unknown>) {

    if (this.bClosed) {
      throw new Error('面板已关闭。');
    }

    const command = parseDesktopCommand(input);
    this.touch();
    const channel = await this.connection();
    const reply = await channel.request(command);
    this.touch();
    return reply;
  }

  public visibility(bHidden: boolean) {

    this.bHidden = bHidden;
    this.touch();
  }

  public close() {

    if (this.bClosed) {
      return;
    }

    if (this.channel) {
      this.channel.close();
      this.bConnected = false;
    }

    this.bClosed = true;
  }

  private touch() {

    this.expires = Date.now() + (this.bHidden ? 90000 : 15000);
  }

  private async connection() {

    if (this.bOpening) {
      throw new Error('正在连接本机后台。');
    }

    if (!this.bConnected) {
      this.bOpening = true;

      try {
        const channel = await Channel.open(DESKTOP, __dirname, process.execPath);

        if (this.bClosed) {
          channel.close();
          throw new Error('面板已关闭。');
        }

        this.channel = channel;
        this.bConnected = true;
      } finally {
        this.bOpening = false;
      }
    }

    if (!this.channel) {
      throw new Error('未能建立本机连接。');
    }

    if (!this.channel.connected) {
      throw new Error('本机后台已断开，请重新打开 ChatManager 面板并核对项目。');
    }

    return this.channel;
  }
}

class Desktop {
  private activation?: Channel;

  private readonly server = new Server(
    { name: 'chatmanager', version: VERSION }, { capabilities: { resources: {}, tools: {} } },
  );

  private readonly panels = new Map<string, Panel>();

  private readonly sweep = setInterval(this.expirePanels.bind(this), 1000).unref();

  private bClosed = false;

  public async serve() {

    this.server.setRequestHandler(ListToolsRequestSchema, listTools);
    this.server.setRequestHandler(ListResourcesRequestSchema, listResources);
    this.server.setRequestHandler(ReadResourceRequestSchema, readResource);
    this.server.setRequestHandler(CallToolRequestSchema, this.call.bind(this));
    this.server.onclose = this.closePanels.bind(this);
    // 宿主结束标准输入时主动释放连接，不等面板超时或宿主强制停止插件进程。
    process.stdin.once('end', this.server.onclose);
    await this.server.connect(new StdioServerTransport());
    await this.connectBackground();
  }

  private async connectBackground() {

    try {
      const channel = await Channel.open(DESKTOP, __dirname, process.execPath);

      if (this.bClosed) {
        channel.close();
      } else {
        this.activation = channel;
      }
    } catch (error) {
      console.error('ChatManager 后台将在打开项目时重试', errorText(error));
    }
  }

  private async call(request: CallToolRequest): Promise<CallToolResult> {

    const { name, arguments: args } = request.params;
    let response: CallToolResult;

    try {
      if (name === 'open_chatmanager') {
        z.strictObject({}).parse(args ?? {});
        response = this.open();
      } else if (name === 'chatmanager_panel') {
        const { view, input } = panelInput.parse(args);
        const data = await this.panel(view, input);
        response = { content: [{ type: 'text', text: '已更新面板。' }], structuredContent: { ...data } };
      } else {
        throw new Error('不支持此操作。');
      }
    } catch (error) {
      response = { isError: true, content: [{ type: 'text', text: errorText(error) }] };
    }

    return response;
  }

  private open(): CallToolResult {

    if (this.panels.size >= 32) {
      throw new Error('打开的面板过多，请先关闭不用的面板。');
    }

    // 只向本次工具结果的界面元数据交付临时编号，不在模型可见内容中放入项目或操作权限。
    const view = randomUUID();
    this.panels.set(view, new Panel());
    return {
      content: [{ type: 'text', text: '已打开 ChatManager 面板，请在面板内核对项目。' }],
      _meta: { 'chatmanager/view': view },
    };
  }

  private async panel(view: string, input: Record<string, unknown>) {

    const panel = this.panels.get(view);

    if (!panel) {
      throw new Error('面板连接已过期，请从 ChatManager 入口重新打开。');
    }

    if (Date.now() >= panel.expires) {
      this.panels.delete(view);
      panel.close();
      throw new Error('面板连接已过期，请从 ChatManager 入口重新打开。');
    }

    let reply: Partial<View> = {};

    if (input.op === 'close') {
      this.panels.delete(view);
      panel.close();
    } else if (input.op === 'visibility') {
      panel.visibility(z.boolean().parse(input.bHidden));
    } else {
      reply = await panel.run(input);

      if (input.op === 'catalog') {
        reply.suggested = await this.projectHint();
      }
    }

    return reply;
  }

  private async projectHint() {

    const capabilities = this.server.getClientCapabilities();
    let hint = '';

    if (capabilities && capabilities.roots) {
      try {
        const result = await this.server.listRoots({}, { timeout: 1500 });

        if (result.roots.length === 1) {
          const { uri } = result.roots[0];

          if (uri.startsWith('file:///')) {
            hint = fileURLToPath(uri);
          }
        }
      } catch {
        // 宿主未提供可靠的当前目录时留在项目选择页。
      }
    }

    return hint;
  }

  private expirePanels() {

    const now = Date.now();

    for (const [view, panel] of this.panels) {
      if (now >= panel.expires) {
        this.panels.delete(view);
        panel.close();
      }
    }
  }

  private closePanels() {

    if (this.bClosed) {
      return;
    }

    clearInterval(this.sweep);

    if (this.activation) {
      this.activation.close();
    }

    for (const panel of this.panels.values()) {
      panel.close();
    }

    this.panels.clear();
    this.bClosed = true;
  }
}

const desktop = new Desktop();
void desktop.serve();
