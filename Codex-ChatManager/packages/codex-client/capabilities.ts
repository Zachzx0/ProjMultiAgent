import { type JsonMap, CodexRpc } from './rpc';
import { object, string } from '../session-reader/record';
import type { Model, Capability, Input } from '../protocol/live';
import { HubFailure } from '../database/store';

export function objects(value: unknown) {

  return Array.isArray(value) ? value.map(object) : [];
}

export function turnPermissions(request: Input): JsonMap {

  const permission = request.permission ?? (request.bWrite ? 'write' : 'read');
  const settings: JsonMap = { approvalPolicy: 'on-request', approvalsReviewer: 'user' };

  if (permission === 'full') {
    settings.approvalPolicy = 'never';
    settings.sandboxPolicy = { type: 'dangerFullAccess' };
  } else if (permission === 'write' || permission === 'restricted') {
    if (permission === 'restricted') {
      settings.approvalPolicy = 'untrusted';
    }

    settings.sandboxPolicy = {
      type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
    };
  } else {
    settings.sandboxPolicy = { type: 'readOnly', networkAccess: false };
  }

  return settings;
}

export class Capabilities {
  public readonly info: Capability = { active: '', models: [], skills: [], tools: [], bPlan: false };

  private readonly paths = new Map<string, string>();

  private readonly client: CodexRpc;

  public constructor(client: CodexRpc, active: string) {

    this.client = client;
    this.info.active = active;
  }

  public async load(cwd: string, threadId: string) {

    await Promise.allSettled([
      this.models(), this.skills(cwd), this.tools(threadId), this.presets(),
    ]);
    return this.info;
  }

  public inputs(request: Input) {

    const input: JsonMap[] = [];

    if (request.message.trim()) {
      input.push({ type: 'text', text: request.message, text_elements: [] });
    }

    for (const file of request.attachments) {
      if (file.bImage) {
        if (!/^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(file.body)) {
          throw new HubFailure('图片内容无效');
        }

        input.push({ type: 'image', url: file.body });
      } else {
        input.push({ type: 'text', text: '\n引用 ' + file.name + '\n' + file.body, text_elements: [] });
      }
    }

    for (const name of request.skills) {
      const path = this.paths.get(name);

      if (!path) {
        throw new HubFailure('当前工程中没有选中的技能');
      }

      input.push({ type: 'skill', name, path });
    }

    if (!input.length) {
      throw new HubFailure('请先输入消息或选择附件');
    }

    return input;
  }

  public settings(request: Input) {

    const model = request.model || this.info.active;
    const config = turnPermissions(request);
    // 历史模型可能已从当前选择器移除，此时把原始图片交由原会话的服务校验。
    let selected: Model = { id: this.info.active, efforts: [] };

    for (const candidate of this.info.models) {
      if (candidate.id === model) {
        selected = candidate;
        break;
      }
    }

    if (selected.id !== model) {
      throw new HubFailure('当前服务没有提供这个模型');
    }

    if (request.model) {
      config.model = model;
    }

    if (selected.bImages === false) {
      for (const file of request.attachments) {
        if (file.bImage) {
          throw new HubFailure('当前模型不支持图片，请选择支持图片的模型，或移除图片后再发送。');
        }
      }
    }

    if (request.effort) {
      if (!selected.efforts.includes(request.effort)) {
        throw new HubFailure('当前模型不支持这个推理强度');
      }

      config.effort = request.effort;
    }

    if (request.bPlan) {
      if (!this.info.bPlan) {
        throw new HubFailure('服务未提供计划模式');
      }
    }

    if (this.info.bPlan) {
      config.collaborationMode = {
        mode: request.bPlan ? 'plan' : 'default',
        settings: { model, reasoning_effort: request.effort || null, developer_instructions: null },
      };
    }

    return config;
  }

  private async models() {

    const seen = new Set<string>();
    let cursor = '';

    do {
      seen.add(cursor);
      const response = await this.client.request('model/list', { limit: 100, cursor: cursor || null, includeHidden: true }, 8000);

      for (const row of objects(response.data)) {
        const id = string(row.model ?? row.id);

        if (row.hidden === true) {
          if (id !== this.info.active) {
            continue;
          }
        }

        const efforts = [];

        for (const option of objects(row.supportedReasoningEfforts)) {
          efforts.push(string(option.reasoningEffort));
        }

        const modalities = Array.isArray(row.inputModalities) ? row.inputModalities : [];
        const model: Model = { id, efforts };

        if (modalities.length) {
          model.bImages = modalities.includes('image');
        }

        this.info.models.push(model);
      }

      cursor = string(response.nextCursor);
    } while (cursor && !seen.has(cursor));
  }

  private async skills(cwd: string) {

    const result = await this.client.request('skills/list', { cwds: [cwd] }, 8000);

    for (const group of objects(result.data)) {
      for (const item of objects(group.skills)) {
        if (item.enabled === true) {
          const name = string(item.name);
          this.paths.set(name, string(item.path));
        }
      }
    }

    this.info.skills = [...this.paths.keys()].sort();
  }

  private async tools(threadId: string) {

    const result = await this.client.request('mcpServerStatus/list', { threadId, limit: 100 }, 8000);

    for (const service of objects(result.data)) {
      for (const name of Object.keys(object(service.tools))) {
        this.info.tools.push(string(service.name) + '/' + name);
      }
    }
  }

  private async presets() {

    const result = await this.client.request('collaborationMode/list', {}, 5000);

    for (const row of objects(result.data)) {
      if (row.mode === 'plan') {
        this.info.bPlan = true;
      }
    }
  }
}
