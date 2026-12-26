import { object, string, type RecordData } from '../../../packages/session-reader/record';
import { type Capability, type Profile, unavailable } from '../../../packages/chatmanager/work';
import { VERSION } from '../../../packages/chatmanager/protocol';
import type { Transport } from './transport';

const clientInfo = { name: 'chatmanager', title: 'ChatManager', version: VERSION };

export function rows(value: unknown): RecordData[] {

  let parts: RecordData[] = [];

  if (Array.isArray(value)) {
    parts = value.map(object);
  }

  return parts;
}

function effortId(item: RecordData) {

  return string(item.reasoningEffort);
}

function addCodexModel(info: Capability, item: RecordData) {

  const id = string(item.model) || string(item.id);

  if (id) {
    if (!item.hidden) {
      const efforts = rows(item.supportedReasoningEfforts).map(effortId);
      const preferred = string(item.defaultReasoningEffort) || efforts[0] || '';
      info.models.push({ id, name: string(item.displayName) || id, efforts, preferred });

      if (item.isDefault) {
        info.preferred = id;
      }
    }
  }
}

export async function codexModels(rpc: Transport) {

  await rpc.request('initialize', { clientInfo, capabilities: { experimentalApi: true } });
  rpc.write({ method: 'initialized', params: {} });
  const auth = await rpc.request('account/read', { refreshToken: false });

  if (!auth.account) {
    if (auth.requiresOpenaiAuth !== false) {
      throw new Error('Codex 未登录，请先在本机登录。');
    }
  }

  const info = unavailable('Codex');
  const visited = new Set<string>();
  let cursor = '';

  do {
    visited.add(cursor);
    const data = await rpc.request('model/list', { limit: 100, cursor: cursor || null, includeHidden: false });

    for (const item of rows(data.data)) {
      addCodexModel(info, item);
    }

    cursor = string(data.nextCursor);
  } while (cursor && !visited.has(cursor));

  info.modes.push('default');

  try {
    const modes = await rpc.request('collaborationMode/list', {});

    for (const row of rows(modes.data)) {
      if (row.mode === 'plan') {
        info.modes.push('plan');
      }
    }
  } catch {
    // 旧版工具没有提供协作模式，只展示实际可用的默认模式。
  }

  return ready(info);
}

function ready(info: Capability) {

  if (!info.models.length) {
    throw new Error(info.tool + ' 未提供模型，请检查本机登录状态、订阅和网络。');
  }

  if (!info.modes.length) {
    throw new Error(info.tool + ' 没有可用的受限模式。');
  }

  if (!info.preferred) {
    info.preferred = info.models[0].id;
  }

  info.status = '就绪';
  return info;
}

function matchingId(id: string, entry: RecordData) {

  return entry.id === id;
}

function option(result: RecordData, name: string) {

  return rows(result.configOptions).find(matchingId.bind(null, name));
}

function valueOf(result: RecordData, name: string) {

  const entry = option(result, name);
  let value = '';

  if (entry) {
    value = string(entry.currentValue);
  }

  return value;
}

function available(result: RecordData, name: string) {

  const entry = option(result, name);
  let options: RecordData[] = [];

  if (entry) {
    options = rows(entry.options);
  }

  return options;
}

function modelNames(entry: RecordData) {

  return string(entry.modelId);
}

function addAgyModel(info: Capability, names: string[], result: RecordData, item: RecordData) {

  const id = string(item.value);
  const prefix = id + '-';
  const efforts: string[] = [];

  for (const name of names) {
    if (name.startsWith(prefix)) {
      const level = name.slice(prefix.length);

      if (/^(none|minimal|low|medium|high|xhigh|max)$/u.test(level)) {
        efforts.push(level);
      }
    }
  }

  let preferred = valueOf(result, 'thought_level');

  if (!efforts.includes(preferred)) {
    preferred = efforts[0] || '';
  }

  if (names.includes(id) || efforts.length) {
    info.models.push({ id, name: string(item.name) || id, efforts, preferred });
  }
}

export async function agyModels(rpc: Transport) {

  const init = await rpc.request('initialize', { protocolVersion: 1, clientInfo, clientCapabilities: {} });

  if (init.protocolVersion !== 1) {
    throw new Error('Antigravity 协议版本不兼容。');
  }

  const session = await rpc.request('session/new', { cwd: rpc.cwd, mcpServers: [] }, 45000);
  const info = unavailable('Antigravity');
  const names = rows(object(session.models).availableModels).map(modelNames);

  for (const item of available(session, 'model')) {
    addAgyModel(info, names, session, item);
  }

  for (const mode of available(session, 'mode')) {
    if (mode.value === 'default' || mode.value === 'plan') {
      info.modes.push(mode.value);
    }
  }

  info.preferred = valueOf(session, 'model');
  return { capability: ready(info), session };
}

export async function configureAgy(rpc: Transport, session: RecordData, profile: Profile) {

  const sessionId = string(session.sessionId);
  const selections = [['model', profile.model], ['mode', profile.mode]];
  let result = session;

  if (profile.effort) {
    selections.push(['thought_level', profile.effort]);
  }

  for (const [configId, value] of selections) {
    if (valueOf(result, configId) !== value) {
      result = await rpc.request('session/set_config_option', { sessionId, configId, value });
    }
  }

  for (const [name, expected] of selections) {
    if (valueOf(result, name) !== expected) {
      throw new Error('Antigravity 未确认选定的模型、模式或思考等级，已拦截。');
    }
  }

  return sessionId;
}
