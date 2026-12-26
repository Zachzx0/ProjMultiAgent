import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { action, fixture } from './fixture.mjs';

export const codex = { tool: 'Codex', model: 'text-one', effort: 'low', mode: 'default' };
export const agy = { tool: 'Antigravity', model: 'text-two', effort: 'high', mode: 'plan' };

export async function settle() {

  await tick();
  await tick();
  await tick();
}

class Call {
  pending = Promise.withResolvers();

  bCancelled = false;

  input = '';

  profile;

  start = 0;

  stop = 0;

  async run(profile, input, hooks) {

    this.input = input;
    this.profile = profile;
    this.start = Date.now();
    const id = randomUUID();
    hooks.beforeSend(id, '');
    hooks.started(id, randomUUID());
    return this.pending.promise;
  }

  cancel() {

    this.stop = Date.now();
    this.bCancelled = true;
  }

  async end(status, text) {

    this.pending.resolve({ status, text });
    await settle();
  }

  async propose(path, content, operation = 'write') {

    await this.end('完成', JSON.stringify({ summary: '合成候选', files: [{ path, operation, content }] }));
  }
}

class Provider {
  calls = [];

  async detect(tool) {

    const id = tool === 'Codex' ? codex.model : agy.model;
    return {
      tool, status: '就绪', preferred: id, modes: ['default', 'plan'], error: '',
      models: [{ id, name: id, efforts: ['low', 'high'], preferred: 'low' }],
    };
  }

  create() {

    const call = new Call();
    this.calls.push(call);
    return call;
  }
}

export function task(text, files, needs = [], code = '') {

  return { code, text, acceptance: '核验 ' + text, files, needs, decisions: [] };
}

class Rig {
  provider = new Provider();

  db;

  service;

  root;

  alpha;

  beta;

  home;

  binding;

  requirement;

  editor;

  project;

  constructor(location, classes) {

    Object.assign(this, location);
    this.db = new classes.WorkspaceStore(location.home);
    this.service = new classes.Projects(this.db, this.provider);
    this.project = this.connect().project.id;
    this.desktop();
  }

  connect() {

    const joined = this.request({ op: 'workspace', path: this.alpha });
    this.binding = joined.current.binding;
    return joined.current;
  }

  desktop() {

    const joined = this.service.handle('d', 'Codex', { op: 'grant', path: this.alpha });
    this.editor = joined.current.binding;
  }

  async configure() {

    for (const tool of ['Codex', 'Antigravity']) {
      this.request({ op: 'probe', tool });
    }

    await settle();

    for (const stage of ['讨论', '计划', '执行']) {
      const agents = this.read().agents;
      this.request({ op: 'defaults', stage, version: agents.revision, id: randomUUID(), profile: codex });
    }
  }

  request(input) {

    const data = { ...input };

    if (input.op !== 'workspace') {
      data.binding = this.binding;
    }

    const result = this.service.handle('v', 'VS Code', data);

    if (result.current) {
      assert.equal(result.current.agents.warning, '');
    }

    return result;
  }

  read() {

    return this.request({ op: 'read' }).current;
  }

  book() {

    return this.read().library.book;
  }

  job(code) {

    for (const job of this.book().jobs) {
      if (job.task.code === code) {
        return job;
      }
    }

    throw new Error(code);
  }

  session(id) {

    for (const node of this.book().sessions) {
      if (node.id === id) {
        return node;
      }
    }

    throw new Error(id);
  }

  command(kind, session, extra = {}) {

    return action(this.binding, 'change', {
      requirement: this.requirement, version: this.book().version, session, action: kind, ...extra,
    });
  }

  change(kind, session, extra = {}) {

    return this.request(this.command(kind, session, extra)).receipt;
  }

  create() {

    const cmd = action(this.binding, 'change', { action: 'new', name: '阶段验收', requirement: '', version: 0 });
    const view = this.request(cmd);
    this.requirement = view.receipt;
    return view.current.library.focus.session;
  }

  plan(parent, tasks) {

    const id = this.change('session', parent, { stage: '计划' });

    for (const item of tasks) {
      this.change('task', id, { task: item });
    }

    return id;
  }

  confirm(plan, ...codes) {

    return this.change('confirm', plan, { codes });
  }

  control(code, operation, extra = {}) {

    const job = this.job(code);
    const attempt = job.attempts.at(-1);
    const data = { target: code, operation, ...extra };

    if (attempt) {
      data.attempt = attempt.id;
      data.token = attempt.evidence;
    }

    return this.change('control', job.owner, data);
  }

  state(code, status) {

    const job = this.job(code);
    assert.equal(job.status, status, code + ' · ' + job.status + ' · ' + job.reason);
  }

  async dispose() {

    this.service.leave('v', '测试结束');
    this.service.leave('d', '测试结束');

    for (const call of this.provider.calls) {
      call.pending.resolve({ status: '已暂停', text: '测试已停止' });
    }

    await settle();
    this.db.close();
  }
}

export async function createRig() {

  const location = await fixture();
  const rig = await openRig(location);
  await rig.configure();
  return rig;
}

export async function openRig(location) {

  const entry = join(location.root, 'engine.mjs');
  await build({
    stdin: {
      contents: [
        "export { WorkspaceStore } from './apps/chatmanager/service/store';",
        "export { Projects } from './apps/chatmanager/service/projects';",
      ].join('\n'),
      resolveDir: process.cwd(), loader: 'ts',
    },
    outfile: entry, platform: 'node', target: 'node24', bundle: true, format: 'esm',
  });
  const types = await import(pathToFileURL(entry).href);
  return new Rig(location, types);
}
