import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { desktop, fixture, openView, panel, runtime } from './fixture.mjs';

const { root, home, alpha, beta, Channel } = await fixture();
const nativeHome = join(root, 'native');
const out = join(root, 'exports');
process.env.CHATMANAGER_CODEX_HOME = nativeHome;
process.env.CHATMANAGER_EXPORT_HOME = out;

class User {
  request;

  bound;

  data;

  constructor(call, state) {

    this.request = call;
    this.data = state.current.library;
    this.bound = state.current.binding;
  }

  async act(body) {

    const value = await this.request({ binding: this.bound, ...body });

    if (value.current) {
      this.data = value.current.library;
    }

    return value;
  }

  change(action, rest = {}) {

    let version = 0;

    if (this.data.book) {
      version = this.data.book.version;
    }

    const { session, requirement } = this.data.focus;
    return this.act({ op: 'change', action, id: randomUUID(), requirement, session, version, ...rest });
  }

  select(session, requirement = this.data.focus.requirement) {

    return this.act({ op: 'focus', requirement, session });
  }

  get current() {

    return this.data.focus.session;
  }

  get book() {

    return this.data.book;
  }

  session(id) {

    return this.book.sessions.find(byId.bind(null, id));
  }

  async child(stage, name, parent = this.current, options = {}) {

    await this.change('session', { name, stage, session: parent, ...options });
    return this.current;
  }

  async send(text, options = {}) {

    const value = await this.change('send', { text, ...options });
    return value.receipt;
  }

  async inspect(kind, text = '') {

    const value = await this.act({ op: 'context', cursor: this.data.focus.cursor, kind, text });
    assert.equal(value.current, undefined);
    assert.deepEqual(value.projects, []);
    return value.lookup.hits;
  }

  async query(kind, options = {}) {

    const value = await this.act({ op: 'query', cursor: this.data.focus.cursor, kind, ...options });
    return value.lookup;
  }
}

function byId(id, item) {

  return item.id === id;
}

function getId(row) {

  return row.id;
}

function getState(row) {

  return row.state;
}

async function createTree(a, other) {

  await a.change('new', { name: '背包搜索', description: '按名称筛选道具' });
  const book = a.book.id;
  const A1 = a.current;
  const rootMessage = await a.send('共同规则 · 清空后还原');
  const B2 = await a.child('计划', 'B2', A1, { target: rootMessage, quote: '清空后还原' });
  const base = await a.send('B2 可见工作');
  const { code, text, files, needs, decisions } = a.session(B2).plan.tasks[0];
  await a.change('task', { task: { code, text, files, needs, decisions, acceptance: '祖先录入的验收条件' } });
  const C2 = await a.child('讨论', 'C2');
  const self = await a.send('C2 可见内容');
  const child = await a.child('计划', '后代');
  const below = await a.send('不可见后代');
  const B4 = await a.child('计划', 'B4', A1);
  const privatePlan = await a.send('B4 禁止外传');
  await a.change('confirm');
  const exec = a.current;
  const C4 = await a.child('讨论', 'C4', B4);
  const raw = await a.send('C4 内部原话');
  const outcome = await a.send('结论：输入不足两个字也要响应');
  assert.equal(a.session(B4).plan.conclusions.length, 1);
  assert.equal(a.session(B4).confirmed[0].conclusions.length, 0);
  await a.select(B4);
  const versions = await a.inspect('materials');
  assert.equal(new Set(versions.map(getId)).size, versions.length);
  assert.match(JSON.stringify(versions), /B4 · 已确认 v1/);
  assert.match(JSON.stringify(versions), /B4 · 草稿/);
  assert.deepEqual(await a.inspect('search', '祖先录入的验收条件'), []);
  await a.select(exec);
  const materials = await a.inspect('materials');
  assert.match(JSON.stringify(materials), /B4 禁止外传/);
  assert.doesNotMatch(JSON.stringify(materials), /两个字/);
  assert.deepEqual(await a.inspect('search', '两个字'), []);
  await a.select(C4);
  await other.change('new', { name: '另一个需求' });
  const outside = await other.send('同名目录不同项目');
  return { book, A1, rootMessage, B2, C2, self, base, child, below, B4, exec, privatePlan, C4, raw, outcome, outside };
}

async function boundaries(a, b, other, ids) {

  await b.change('new', { name: '秘密需求' });
  const separate = await b.send('隔壁需求');
  await b.select(ids.C2, ids.book);
  assert.deepEqual((await b.inspect('list')).map(getId), [ids.C2, ids.B2, ids.A1]);
  assert.equal((await b.inspect('search', '祖先录入的验收条件')).length, 1);

  for (const id of [ids.self, ids.base, ids.rootMessage]) {
    assert.equal((await b.inspect('entry', id)).length, 1);
  }

  for (const id of [ids.below, ids.privatePlan, ids.raw, ids.outcome, ids.outside, separate]) {
    assert.deepEqual(await b.inspect('entry', id), []);
  }

  for (const text of ['内部原话', '两个字', '不可见后代', '不同项目', '隔壁需求', '禁止外传']) {
    assert.deepEqual(await b.inspect('search', text), []);
  }

  assert.equal((await b.query('search', { text: '内原' })).hits[0].id, ids.raw);
  assert.deepEqual(await b.inspect('search', '内原'), []);
  const cursor = b.data.focus.cursor;
  await assert.rejects(b.act({ op: 'context', kind: 'list', cursor, session: ids.C4 }), /格式/);
  await b.select(ids.B2);
  await assert.rejects(b.act({ op: 'context', kind: 'list', cursor }), /范围/);
  await assert.rejects(other.select(ids.C4, ids.book), /没有此需求/);
  await b.select(ids.C2);
  assert.equal(a.current, ids.C4);
  console.log('PASS 2.3, 2.8 · self, ancestors, descendants, siblings, books, roots, stale capability and user search');
}

async function sharing(a, b, ids) {

  const preview = (await a.query('preview', { target: ids.outcome })).preview;
  assert.equal(preview.names.length, 7);
  assert.match(preview.title, /需求讨论/);
  assert.deepEqual(await b.inspect('search', '两个字'), []);
  await a.query('dismiss', { token: preview.token });
  await assert.rejects(a.change('publish', { target: ids.outcome, token: preview.token }), /预览/);
  assert.equal(a.session(ids.B4).plan.conclusions.length, 1);
  const initial = (await a.query('preview', { target: ids.outcome })).preview;
  assert.notEqual(initial.token, preview.token);
  await assert.rejects(a.change('publish', { target: ids.outcome, token: preview.token }), /预览/);
  await b.change('disable', { session: ids.A1 });
  await assert.rejects(a.change('publish', { target: ids.outcome, token: initial.token }), /更新/);
  await assert.rejects(a.query('preview', { target: ids.outcome }), /禁用/);
  await b.change('enable', { session: ids.A1 });
  await a.act({ op: 'read' });
  const ready = (await a.query('preview', { target: ids.outcome })).preview;
  const share = { token: ready.token, target: ids.outcome, id: randomUUID(), version: a.book.version };
  await a.change('publish', share);
  await a.change('publish', share);
  assert.equal((await b.inspect('search', '两个字')).length, 1);
  assert.deepEqual(await b.inspect('entry', ids.raw), []);
  const shared = await b.inspect('entry', share.id);
  assert.equal(shared[0].text, '输入不足两个字也要响应');
  assert.ok(!JSON.stringify(shared).includes(ids.C4));
  await a.send('结论：改为一个字就响应');
  assert.deepEqual(await b.inspect('search', '一个字'), []);
  assert.equal(a.session(ids.B4).plan.conclusions[0].text, '改为一个字就响应');
  await a.change('disable', { session: ids.B4 });
  await a.send('结论：计划禁用期间');
  assert.equal(a.session(ids.B4).pending.length, 1);
  await a.change('enable', { session: ids.B4 });
  assert.equal(a.session(ids.B4).pending.length, 1);
  const obsolete = a.session(ids.B4).pending[0].id;
  await a.send('结论：更新尚未核对的结论');
  await assert.rejects(a.change('synchronize', { session: ids.B4, target: obsolete }), /变化/);
  await a.change('synchronize', { session: ids.B4, target: a.session(ids.B4).pending[0].id });
  assert.equal(a.session(ids.B4).pending.length, 0);
  assert.equal(a.session(ids.B4).plan.conclusions[0].text, '更新尚未核对的结论');
  assert.equal(a.session(ids.B4).confirmed[0].conclusions.length, 0);
  await a.select(ids.exec);
  const nested = await a.send('结论：深层执行反馈');
  const deep = await a.query('preview', { target: nested });
  assert.equal(deep.preview.title, ready.title);
  const leaf = await a.child('讨论', '隔两级的讨论', ids.exec);
  const fromLeaf = await a.send('结论：跨执行和计划分享');
  const upper = (await a.query('preview', { target: fromLeaf })).preview;
  assert.equal(upper.title, ready.title);
  await a.change('publish', { target: fromLeaf, token: upper.token });
  assert.equal((await b.inspect('search', '跨执行和计划')).length, 1);
  assert.deepEqual(await b.inspect('entry', fromLeaf), []);
  await a.child('计划', '更深的计划', leaf);
  const inner = await a.send('结论：不越级');
  await a.change('disable', { session: leaf });
  await assert.rejects(a.query('preview', { target: inner }), /禁用/);
  await a.change('enable', { session: leaf });
  const local = (await a.query('preview', { target: inner })).preview;
  assert.match(local.title, /隔两级的讨论/);
  await a.select(ids.A1);
  const top = await a.send('结论：根节点');
  await assert.rejects(a.query('preview', { target: top }), /没有上级讨论/);
  console.log('PASS 2.4, 2.5 · drafts, cancellation, partial sharing, frozen version, stale preview, nearest discussion');
}

async function decisions(a, b, ids) {

  await a.select(ids.C4);
  await a.send('1. 保留历史搜索\n2. 支持拼音\n3. 智能纠错');
  const request = { id: randomUUID(), version: a.book.version };
  const verdict = '第一项可以，第二项再考虑，第三项不要做';
  await a.send(verdict, request);
  await a.send(verdict, request);
  assert.deepEqual(a.book.decisions.map(getState), ['已确认', '待确认', '已否决']);
  assert.equal(a.book.decisions[0].source, request.id);
  assert.equal(a.book.decisions[1].history.length, 1);
  await a.send('> 同意');
  await a.send('他回答“同意”');
  assert.deepEqual(a.book.decisions.map(getState), ['已确认', '待确认', '已否决']);
  assert.deepEqual(await b.inspect('search', '拼音'), []);
  await b.select(ids.C4);
  const correction = { target: a.book.decisions[1].id, text: '暂不支持拼音', state: '已否决', bPublic: false };
  await b.change('decision', correction);
  await assert.rejects(a.change('decision', { ...correction, state: '已确认' }), /另一端/);
  await a.send(verdict, request);
  assert.equal(a.book.decisions[1].state, '已否决');
  assert.equal(a.book.decisions[1].history.length, 2);
  await b.select(ids.C2);
  assert.deepEqual(await b.inspect('search', '保留历史'), []);
  await a.change('decision', { target: a.book.decisions[0].id, text: '允许历史搜索', state: '已确认', bPublic: true });
  assert.equal((await b.inspect('search', '允许历史')).length, 1);
  assert.deepEqual(await b.inspect('search', '纠错'), []);
  console.log('PASS 2.7, 2.9 · 3 verdicts, quoted agreement, trace, user correction, stale write and explicit disclosure');
}

function sample(role, text) {

  const type = role === 'user' ? 'input_text' : 'output_text';
  return { type: 'response_item', payload: { type: 'message', role, content: [{ type, text }] } };
}

async function log(homeDir, cwd, id) {

  const data = [
    { type: 'session_meta', payload: { id, cwd, timestamp: '2026-12-24' } },
    sample('user', '只引用选中的三个字，其他部分保密。'),
    sample('system', '隐藏的系统内容'), sample('developer', '开发者内容'), sample('assistant', '普通回复'),
    { ...sample('assistant', '不显示记录'), hidden: true },
    { ...sample('assistant', '非最终输出'), channel: 'analysis' },
    { type: 'response_item', payload: { type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: '隐藏的片段', is_hidden: true }] } },
    { type: 'response_item', payload: { type: 'function_call_output', output: '工具内容' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_image', text: '附件' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', channel: 'analysis',
      content: [{ type: 'output_text', text: '隐藏记录' }] } },
  ];
  await writeFile(join(homeDir, 'rollout-' + id + '.jsonl'), data.map(encode).join('\n') + '\n');
}

function encode(data) {

  return JSON.stringify(data);
}

async function importHistory(a) {

  const folder = join(nativeHome, 'sessions');
  await mkdir(folder, { recursive: true });
  const source = randomUUID();
  await log(folder, alpha, source);
  await log(folder, beta, randomUUID());
  await log(folder, '', randomUUID());
  const list = await a.query('history');
  assert.equal(list.hits.length, 1);
  const token = list.hits[0].id;
  const entries = await a.query('transcript', { target: token });
  assert.equal(entries.hits.length, 2);
  assert.equal(entries.hits[0].session, source);
  const target = entries.hits[0].id;
  await assert.rejects(a.query('excerpt', { target, token, text: '任意文字' }), /选文/);
  const preview = await a.query('excerpt', { target, token, text: '三个字' });
  await a.change('import', { token: preview.preview.token });
  const item = a.session(a.current);
  assert.equal(item.stage, '讨论');
  assert.equal(item.parent, '');
  assert.equal(item.messages.length, 1);
  assert.ok(item.messages[0].source.includes(source));
  assert.equal(item.messages[0].text, '三个字');
  assert.doesNotMatch(JSON.stringify(a.book), /其他部分保密|普通回复|工具内容|隐藏记录|附件/);
  console.log('PASS 2.6 · same-root visible text selection only, no hidden content, no native continuation');
}

async function life(a, b, ids) {

  await a.select(ids.C4);
  const draft = { op: 'draft', id: randomUUID(), requirement: ids.book, session: ids.C4, text: '未发出的草稿', version: 0 };
  await a.act(draft);
  await a.act(draft);
  await b.select(ids.C4);
  assert.equal(b.data.draft.text, draft.text);
  assert.equal(b.data.draft.version, 1);
  await assert.rejects(b.act({ ...draft, id: randomUUID(), text: '旧输入' }), /另一端/);
  await a.change('rename', { name: '子讨论' });
  await a.change('archive', { session: ids.B4 });
  await assert.rejects(a.select(ids.C4).then(trySend.bind(null, a)), /恢复/);
  await a.change('restore', { session: ids.B4 });
  await a.change('trash', { session: ids.B4 });
  await assert.rejects(a.select(ids.C4), /回收/);
  await assert.rejects(b.inspect('search', '允许历史'), /回收/);
  await b.select(ids.C2);
  assert.deepEqual(await b.inspect('search', '允许历史'), []);
  assert.equal((await b.inspect('search', '跨执行和计划')).length, 1);
  assert.doesNotMatch((await a.query('exportPreview')).preview.text, /允许历史/);
  assert.deepEqual((await a.query('search', { text: '内部原话' })).hits, []);
  await a.change('restore', { session: ids.C4 });
  assert.equal(a.session(ids.C4).parent, ids.B4);
  assert.equal(a.session(ids.B4).state, 'live');
  assert.equal(a.data.draft.text, draft.text);
  await a.change('rename', { session: '', name: '名称筛选', description: '已修改的说明' });
  await a.change('trash', { session: '' });
  const deleted = a.data.records.find(byId.bind(null, ids.book));
  await a.change('restore', { requirement: ids.book, version: deleted.version, session: '' });
  await a.select(ids.C4);
  assert.equal(a.book.name, '名称筛选');
  assert.equal(a.session(ids.C4).name, '子讨论');
  assert.equal(a.session(ids.B4).confirmed.length, 1);
  const before = await readdir(alpha);
  const result = await a.query('exportPreview');
  assert.match(result.preview.text, /允许历史搜索/);
  assert.doesNotMatch(result.preview.text, /原话|未发出|拼音|纠错/);
  const saved = await a.query('export', { token: result.preview.token });
  assert.equal(await readFile(saved.path, 'utf8'), result.preview.text);
  await writeFile(saved.path, '外部修改');
  assert.equal((await a.query('exportPreview')).preview.text, result.preview.text);
  assert.deepEqual(await readdir(alpha), before);
  console.log('PASS 2.1, 2.2 · draft, version, restore, rename, delete, preview = file, no automatic project writes');
}

async function trySend(user) {

  return user.send('禁止发送');
}

async function linkedDecisions(user) {

  const plan = await user.child('计划', '筛选规则');
  const decision = { text: '允许按颜色筛选', bPublic: false };
  const result = await user.change('decision', { ...decision, state: '待确认' });
  const target = result.receipt;
  const task = { code: '', text: '增加颜色筛选项', acceptance: '选中后刷新', files: '', decisions: [target], needs: [] };
  await user.change('task', { task });
  const count = user.book.sessions.length;
  await assert.rejects(user.change('confirm'), /尚未确认/);
  await user.change('decision', { ...decision, target, state: '已否决' });
  await assert.rejects(user.change('confirm'), /尚未确认/);
  await user.act({ op: 'read' });
  assert.equal(user.book.sessions.length, count);
  assert.equal(user.session(plan).confirmed.length, 0);

  await user.change('decision', { ...decision, target, state: '已确认' });
  await user.change('confirm');
  const previous = user.current;
  const { code } = user.session(plan).plan.tasks[0];
  await user.select(plan);
  await user.change('task', { task: { ...task, code, acceptance: '支持取消已选颜色' } });
  await user.change('confirm');
  assert.equal(user.session(user.current).basis, 2);
  assert.match(JSON.stringify(await user.inspect('materials')), /支持取消已选颜色/);
  await user.select(previous);
  assert.equal(user.session(previous).basis, 1);
  const original = JSON.stringify(await user.inspect('materials'));
  assert.match(original, /选中后刷新/);
  assert.doesNotMatch(original, /支持取消已选颜色/);
  console.log('PASS linked decisions · pending and rejected block confirmation, v1 and v2 keep separate criteria');
}

const editor = await Channel.open('VS Code', runtime, process.execPath);
const second = await Channel.open('VS Code', runtime, process.execPath);
const desktopClient = await desktop(home);

try {
  const view = await openView(desktopClient);
  const call = panel.bind(null, desktopClient, view);
  const a = new User(editor.request.bind(editor), await editor.request({ op: 'workspace', path: alpha }));
  const b = new User(call, await call({ op: 'grant', path: alpha }));
  const other = new User(second.request.bind(second), await second.request({ op: 'workspace', path: beta }));
  const ids = await createTree(a, other);
  await boundaries(a, b, other, ids);
  await sharing(a, b, ids);
  await decisions(a, b, ids);
  await importHistory(a);
  await life(a, b, ids);
  await linkedDecisions(other);
  await call({ op: 'close' });
} finally {
  editor.close();
  second.close();
  await desktopClient.close();
}
