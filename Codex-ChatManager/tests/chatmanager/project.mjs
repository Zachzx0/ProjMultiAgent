import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { action } from './fixture.mjs';
import { agy, createRig, task } from './rig.mjs';
import { git, initRepository, setup } from './project-fixture.mjs';

function focus(rig, session) {

  const { current } = rig.request({ op: 'focus', session, requirement: rig.requirement });
  return current.library.focus.cursor;
}

function panel(rig, data) {

  const cursor = rig.read().library.focus.cursor;
  const response = rig.request({ op: 'project', cursor, ...data });
  assert.equal(response.current, undefined);
  return response.lookup.project;
}

async function reply(rig, data) {

  const deadline = Date.now() + 30000;
  let result = panel(rig, data);

  while (result.pending) {
    await wait(15);
    assert.ok(Date.now() < deadline, '项目查询超时');
    result = panel(rig, { phase: 'poll', token: result.pending });
  }

  return result;
}

async function inspect(rig, kind, path = '', text = '', line = 1) {

  return reply(rig, { phase: 'inspect', query: { kind, path, text, line } });
}

async function prepare(rig, intent) {

  return reply(rig, { phase: 'prepare', intent });
}

function confirm(rig, preview) {

  return panel(rig, { phase: 'confirm', token: preview.token, action: preview.action });
}

async function receipt(rig, session, token, status) {

  const deadline = Date.now() + 30000;
  let run = rig.session(session).runs.at(-1);

  while (run.status === '运行中') {
    await wait(30);
    assert.ok(Date.now() < deadline, '等待回执超时');
    run = rig.session(session).runs.at(-1);
  }

  assert.equal(run.id, token);
  assert.equal(run.status, status, run.output);
  return run;
}

async function submit(rig, session, preview, status = '成功') {

  const started = confirm(rig, preview);
  assert.throws(confirm.bind(null, rig, preview), /已失效|已使用/u);
  return receipt(rig, session, started.token, status);
}

async function inspectFromModel(rig, call) {

  const { calls } = rig.provider;
  const index = calls.length;
  const inspectList = [{ kind: 'read', path: 'src/a.mjs' }, { kind: 'status' }];
  await call.end('完成', JSON.stringify({ inspect: inspectList }));
  const deadline = Date.now() + 20000;

  while (calls.length === index) {
    await wait(25);
    assert.ok(Date.now() < deadline, '模型未收到项目结果');
  }

  const next = calls[index];
  assert.match(next.input, /87654/u);
  assert.match(next.input, /当前分支 · main/u);
  assert.doesNotMatch(next.input, /兄弟分支保密|DO_NOT_DISCLOSE|credentials\.json|\.env\b/u);
  return next;
}

async function readOnlyPhase(rig, id) {

  focus(rig, id);
  assert.match((await inspect(rig, 'log')).text, /fixture-only/u);
  assert.match((await inspect(rig, 'read', 'src/a.mjs')).text, /87654/u);
  await assert.rejects(prepare(rig, { action: 'build', recipe: 'npm:build' }), /仅执行会话/u);
  await assert.rejects(prepare(rig, { action: 'push', remote: 'origin', branch: 'main' }), /仅执行会话/u);
  await assert.rejects(prepare(rig, { action: 'commit', files: ['other.txt'], message: 'no' }), /仅执行会话/u);

  rig.change('ask', id, { text: '查询本地实现和 Git。' });
  const next = await inspectFromModel(rig, rig.provider.calls.at(-1));
  await next.end('完成', '{"reply":"代码和状态可见","tasks":[]}');
  const turn = rig.session(id).turns.at(-1);
  assert.equal(turn.status, '完成');
  assert.deepEqual(turn.inspections, ['read src/a.mjs', 'status']);
}

async function scopeChecks(rig) {

  const listing = await inspect(rig, 'list');
  assert.ok(listing.choices.includes('src/'));
  assert.doesNotMatch(listing.text, /\.env\b|\.git\b|credentials\.json/u);
  assert.match((await inspect(rig, 'find', 'src', 'a.mjs')).text, /src\/a\.mjs/u);
  assert.match((await inspect(rig, 'search', '', 'answer')).text, /src\/a\.mjs:1/u);
  assert.doesNotMatch((await inspect(rig, 'search', '', 'DO_NOT_DISCLOSE')).text, /DO_NOT_DISCLOSE/u);
  assert.match((await inspect(rig, 'staged')).text, /unrelated/u);
  assert.match((await inspect(rig, 'branches')).text, /main/u);
  assert.deepEqual((await inspect(rig, 'remotes')).choices, ['origin']);
  git(rig.alpha, 'remote', 'add', 'fixture', 'https://example:placeholder@demo.invalid/owner/git?password=no');
  const addresses = await inspect(rig, 'remotes');
  assert.match(addresses.text, /demo\.invalid\/owner\/git/u);
  assert.doesNotMatch(addresses.text, /example|placeholder|password/u);
  git(rig.alpha, 'remote', 'remove', 'fixture');

  for (const path of ['.git/config', '../other', '.env', 'credentials.json', 'C:/Windows/win.ini', '.codex/history']) {
    await assert.rejects(inspect(rig, 'read', path));
  }

  assert.throws(panel.bind(null, rig, { phase: 'inspect', query: { kind: 'push' } }));
  assert.throws(panel.bind(null, rig, { phase: 'confirm', token: randomUUID(), action: 'commit' }), /已失效/u);
  const id = rig.read().library.focus.session;
  rig.change('ask', id, { text: '确认推送' });
  await rig.provider.calls.at(-1).end('完成', '{"inspect":[{"kind":"push"}]}');
  assert.equal(rig.session(id).turns.at(-1).status, '失败');
  assert.equal(rig.session(id).runs, undefined);
  console.log('PASS · model and panel access, project boundaries, forbidden operations');
}

async function compileSample(rig, execution) {

  const folder = 'compiler';
  const root = join(rig.alpha, folder);
  const compiler = resolve('node_modules/typescript/bin/tsc').replaceAll('\\', '/');
  const build = 'node "' + compiler + '" --target es2022 --module commonjs --skipLibCheck --outDir out sample.ts';
  mkdirSync(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'compiler-fixture', scripts: { build } }));
  writeFileSync(join(root, 'sample.ts'), 'export const sample: number = 87654;\n');

  const intent = { action: 'build', recipe: 'npm:build', folder };
  const previous = await prepare(rig, intent);
  assert.ok(previous.text.includes(build));
  const scripts = { build: build + ' --noEmitOnError' };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'compiler-fixture', scripts }));
  const stale = await submit(rig, execution, previous, '失败');
  assert.match(stale.output, /已变化/u);

  const approved = await prepare(rig, intent);
  assert.ok(approved.text.includes(scripts.build));
  const run = await submit(rig, execution, approved);
  assert.equal(run.task, 'T01');
  const result = readFileSync(join(root, 'out/sample.js'), 'utf8');
  assert.match(result, /exports.sample = 87654/u);
  console.log('PASS · changed recipe refused, confirmed subdirectory TypeScript build produced JavaScript');
}

async function executionChecks(rig, plan) {

  focus(rig, plan);
  const execution = rig.confirm(plan, 'T01');
  const final = await inspectFromModel(rig, rig.provider.calls.at(-1));
  await final.propose('src/a.mjs', 'export const answer = 65432;\n');
  rig.state('T01', '等待授权');
  assert.match(readFileSync(join(rig.alpha, 'src/a.mjs'), 'utf8'), /87654/u);
  rig.control('T01', 'apply');
  rig.state('T01', '待验收');

  focus(rig, execution);
  const diff = await inspect(rig, 'diff', 'src');
  assert.match(diff.text, /65432/u);
  await assert.rejects(prepare(rig, { action: 'commit', files: ['src/a.mjs'], message: 'not yet' }), /保护/u);

  const recipes = await inspect(rig, 'recipes');
  assert.doesNotMatch(JSON.stringify(recipes.recipes), /git push|deploy/u);
  await assert.rejects(prepare(rig, { action: 'test', recipe: 'npm:test:git' }), /没有这个/u);
  await assert.rejects(prepare(rig, { action: 'test', recipe: 'npm:deploy' }), /没有这个/u);
  await assert.rejects(prepare(rig, { action: 'build', recipe: 'npm:build', folder: '../' }));
  const build = await prepare(rig, { action: 'build', recipe: 'npm:build' });
  assert.match(build.text, /node --check src\/a.mjs/u);
  const started = confirm(rig, build);
  assert.throws(rig.control.bind(rig, 'T01', 'accept'), /项目操作/u);
  const success = await receipt(rig, execution, started.token, '成功');
  assert.equal(success.task, 'T01');
  assert.match(success.output, /退出码 0/u);
  await compileSample(rig, execution);

  const bad = await prepare(rig, { action: 'test', recipe: 'npm:test:fail' });
  const failed = await submit(rig, execution, bad, '失败');
  assert.match(failed.output, /missing\.mjs/u);
  rig.change('ask', execution, { text: '诊断测试失败原因。' });
  const analysis = rig.provider.calls.at(-1);
  assert.match(analysis.input, /missing\.mjs/u);
  await analysis.end('完成', '测试入口找不到文件。');

  const test = await prepare(rig, { action: 'test', recipe: 'npm:test' });
  const result = await submit(rig, execution, test);
  assert.match(result.output, /pass 1/u);
  rig.state('T01', '待验收');
  assert.match(rig.job('T01').attempts.at(-1).check, /npm run test · 成功/u);
  rig.control('T01', 'accept');
  rig.state('T01', '已验收');
  console.log('PASS · authorized writes, live npm build/test, failure logs and manual review');
  return execution;
}

async function tokenChecks(rig, session, intent) {

  focus(rig, session);
  const preview = await prepare(rig, intent);
  const binding = rig.editor;
  const { current } = rig.service.handle('d', 'Codex', { op: 'focus', binding, session, requirement: rig.requirement });
  const cursor = current.library.focus.cursor;
  const command = { op: 'project', phase: 'confirm', token: preview.token, action: 'commit', cursor, binding };
  assert.throws(rig.service.handle.bind(rig.service, 'd', 'Codex', command), /已失效/u);

  assert.throws(confirm.bind(null, rig, { ...preview, action: 'push' }), /操作不同/u);
  assert.throws(confirm.bind(null, rig, preview), /已失效/u);
  const cancelled = await prepare(rig, intent);
  panel(rig, { phase: 'dismiss', token: cancelled.token });
  assert.throws(confirm.bind(null, rig, cancelled), /已失效/u);

  const stale = await prepare(rig, intent);
  focus(rig, session);
  assert.throws(confirm.bind(null, rig, stale), /已失效/u);

  rig.request({ op: 'buffers', paths: [join(rig.alpha, 'src/a.mjs')] });
  await assert.rejects(prepare(rig, intent), /未保存/u);
  rig.request({ op: 'buffers', paths: [] });
  const edited = await prepare(rig, intent);
  writeFileSync(join(rig.alpha, 'src/a.mjs'), 'export const answer = 43210;\n');
  const failed = await submit(rig, session, edited, '失败');
  assert.match(failed.output, /变化/u);
  assert.equal(git(rig.alpha, 'log', '-1', '--format=%s'), 'fixture-only');
  console.log('PASS · connection, cursor, one-use confirmation, dismissal, dirty buffer and stale preview');
}

async function publicationChecks(rig, session, origin) {

  const files = ['src/a.mjs', '一 文件.txt', 'remove.txt'];
  git(rig.alpha, 'rm', '--', 'remove.txt');
  const intent = { action: 'commit', files, message: 'local test 123' };
  await tokenChecks(rig, session, intent);

  const preview = await prepare(rig, intent);
  assert.match(preview.text, /43210/u);
  assert.match(preview.text, /new synthetic data/u);
  assert.doesNotMatch(preview.text, /unrelated/u);
  assert.equal(git(rig.alpha, 'log', '-1', '--format=%s'), 'fixture-only');

  await submit(rig, session, preview);
  assert.equal(git(rig.alpha, 'log', '-1', '--format=%s'), intent.message);
  assert.match(git(rig.alpha, 'show', 'HEAD:src/a.mjs'), /43210/u);
  assert.equal(git(rig.alpha, 'show', 'HEAD:一 文件.txt'), 'new synthetic data');
  assert.equal(git(rig.alpha, 'show', 'HEAD:other.txt'), 'original');
  assert.equal(git(rig.alpha, 'diff', '--cached', '--name-only'), 'other.txt');
  assert.doesNotMatch(git(rig.alpha, 'ls-tree', 'HEAD'), /remove\.txt/u);
  assert.equal(git(origin, 'branch', '--list'), '');

  const target = { action: 'push', remote: 'origin', branch: 'staging' };
  await assert.rejects(prepare(rig, { ...target, branch: 'main:other' }));
  await assert.rejects(prepare(rig, { ...target, remote: 'unknown' }));
  const stale = await prepare(rig, target);
  git(rig.alpha, 'remote', 'set-url', 'origin', rig.empty);
  const failed = await submit(rig, session, stale, '失败');
  assert.match(failed.output, /变化/u);
  git(rig.alpha, 'remote', 'set-url', 'origin', origin);
  const push = await prepare(rig, target);
  assert.match(push.text, /origin\/staging/u);
  assert.match(push.text, /local test 123/u);
  assert.equal(git(origin, 'branch', '--list'), '');

  await submit(rig, session, push);
  assert.equal(git(origin, 'rev-parse', 'refs/heads/staging'), git(rig.alpha, 'rev-parse', 'HEAD'));
  assert.doesNotMatch(git(origin, 'branch', '--list'), /main/u);
  assert.equal(git(rig.alpha, 'diff', '--cached', '--name-only'), 'other.txt');
  console.log('PASS · selected content only, separate commit/push, unchanged staging, local bare remote only');
}

function moveHistoricalProject(rig) {

  const path = join(rig.root, '历史项目');
  mkdirSync(path);
  const request = rig.service.handle.bind(rig.service, 'history', 'VS Code');
  const { binding } = request({ op: 'workspace', path }).current;
  const seed = request(action(binding, 'change', { action: 'new', name: '历史需求', requirement: '', version: 0 }));
  const requirement = seed.receipt;
  const session = action(binding, 'change', { action: 'session', requirement, version: 1, stage: '执行' });
  request(session);
  rig.service.leave('history', '历史项目离线');

  renameSync(path, join(rig.root, '已移动的历史项目'));
}

async function interruption(rig, session) {

  moveHistoricalProject(rig);
  const intent = { action: 'test', recipe: 'npm:test:stop' };
  const preview = await prepare(rig, intent);
  const run = confirm(rig, preview);
  await wait(600);
  rig.service.leave('d', '先关闭一端');
  assert.equal(rig.session(session).runs.at(-1).status, '运行中');
  rig.service.leave('v', '最后一端断开');
  assert.equal(rig.service.hasPendingWork(), true);
  rig.connect();
  focus(rig, session);
  assert.equal(rig.session(session).runs.at(-1).status, '运行中');
  panel(rig, { phase: 'cancel', token: run.token });
  await receipt(rig, session, run.token, '已中断');
  rig.change('disable', session);
  assert.throws(panel.bind(null, rig, { phase: 'inspect', query: { kind: 'status' } }), /禁用/u);
  console.log('PASS · command survives missing historical directory and disconnect, manual stop works');
}

async function sourceNavigation() {

  const rig = await createRig();

  try {
    const discussion = rig.create();
    focus(rig, discussion);
    const path = '带 空格.txt';
    const values = [];

    for (let i = 1; i <= 370; i += 1) {
      values.push('同步' + i + ' ' + 'x'.repeat(135));
    }

    writeFileSync(join(rig.alpha, path), values.join('\r\n') + '\r\n');
    writeFileSync(join(rig.alpha, 'other.txt'), '同步289');
    const result = await inspect(rig, 'search', path, '同步289');
    assert.match(result.text, /带 空格.txt:289/u);
    assert.doesNotMatch(result.text, /other.txt/u);
    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0].path, path);
    assert.equal(result.matches[0].line, 289);
    await assert.rejects(inspect(rig, 'search', '.env', 'token'), /受保护/u);

    let line = 1;

    while (line <= values.length) {
      const page = await inspect(rig, 'read', path, '', line);
      assert.ok(page.text.length <= 12000);
      assert.match(page.text, /共 370 行/u);
      const next = page.nextLine ?? values.length + 1;
      assert.ok(next > line);
      assert.ok(next - line <= 180);

      for (let i = line; i < next; i += 1) {
        assert.ok(page.text.includes('\n' + i + '  ' + values[i - 1]), '缺少第 ' + i + ' 行');
      }

      line = next;
    }

    await assert.rejects(inspect(rig, 'read', path, '', 371), /起始行/u);
    writeFileSync(join(rig.alpha, path), 'x'.repeat(18000) + '\n下一行');
    const long = await inspect(rig, 'read', path);
    assert.match(long.text, /本行已截断/u);
    assert.equal(long.nextLine, 2);
    assert.match((await inspect(rig, 'read', path, '', 2)).text, /下一行/u);
    writeFileSync(join(rig.alpha, path), '相同关键词\n'.repeat(61));
    const capped = await inspect(rig, 'search', path, '关键词');
    assert.equal(capped.matches.length, 60);
    assert.match(capped.text, /已达/u);
    writeFileSync(join(rig.alpha, path), 'token=' + 'hidden'.repeat(30) + ' needle');
    const safe = await inspect(rig, 'search', '.', 'NEEDLE');
    assert.equal(safe.matches.length, 1);
    assert.match(safe.matches[0].excerpt, /token=\*\*\* needle/u);
    assert.doesNotMatch(JSON.stringify(safe), /hidden/u);
    await assert.rejects(inspect(rig, 'search', path), /请输入/u);
    console.log('PASS · single-file search, locations, bounded pages, long lines and search limits');
  } finally {
    await rig.dispose();
  }
}

async function verifyProject() {

  const rig = await createRig();

  try {
    const origin = setup(rig);
    const root = rig.create();
    const sibling = rig.change('session', '', { stage: '讨论' });
    rig.change('send', sibling, { text: '兄弟分支保密' });
    await readOnlyPhase(rig, root);
    await scopeChecks(rig);

    const plan = rig.change('session', root, { stage: '计划', profile: agy });
    rig.change('task', plan, { task: task('替换常量', 'src/a.mjs') });

    await readOnlyPhase(rig, plan);
    const execution = await executionChecks(rig, plan);
    await publicationChecks(rig, execution, origin);
    focus(rig, sibling);
    rig.change('ask', sibling, { text: '本分支运行过测试吗' });
    const call = rig.provider.calls.at(-1);
    assert.doesNotMatch(call.input, /local test 123|npm run test|missing\.mjs/u);
    await call.end('完成', '{"reply":"无记录"}');

    focus(rig, execution);
    await interruption(rig, execution);
  } finally {
    await rig.dispose();
  }
}

async function nestedRepository() {

  const rig = await createRig();
  const parent = dirname(rig.alpha);

  try {
    initRepository(parent, rig.empty, 'feature');
    mkdirSync(join(parent, 'sibling'));
    writeFileSync(join(parent, 'sibling/unrelated.txt'), 'only sibling\n');
    git(parent, 'add', '--', 'sibling/unrelated.txt');
    git(parent, 'commit', '-m', 'outside-only');
    writeFileSync(join(rig.alpha, 'demo.txt'), 'existing\n');
    git(parent, 'add', '--', 'Demo/demo.txt');
    git(parent, 'commit', '-m', 'inside-only');
    writeFileSync(join(parent, 'sibling/unrelated.txt'), 'do not include\n');
    git(parent, 'add', '--', 'sibling/unrelated.txt');
    writeFileSync(join(rig.alpha, 'demo.txt'), 'current project\n');
    writeFileSync(join(rig.alpha, 'new.txt'), 'new file\n');

    rig.create();
    const session = rig.change('session', '', { stage: '执行' });
    focus(rig, session);
    const changed = await inspect(rig, 'status');
    assert.deepEqual(changed.choices, ['demo.txt', 'new.txt']);
    assert.doesNotMatch(changed.text, /sibling|unrelated/u);
    assert.match((await inspect(rig, 'diff')).text, /current project/u);
    assert.doesNotMatch((await inspect(rig, 'staged')).text, /sibling|unrelated|do not include/u);
    const history = await inspect(rig, 'log');
    assert.match(history.text, /inside-only/u);
    assert.doesNotMatch(history.text, /outside-only/u);

    const intent = { action: 'commit', files: changed.choices, message: 'nested' };
    await assert.rejects(prepare(rig, { ...intent, files: ['../sibling/unrelated.txt'] }));
    git(parent, 'add', '--', 'Demo/demo.txt');
    writeFileSync(join(rig.alpha, 'demo.txt'), 'partial\n');
    await assert.rejects(prepare(rig, intent), /部分暂存/u);
    git(parent, 'add', '--', 'Demo/demo.txt');
    const preview = await prepare(rig, intent);
    assert.doesNotMatch(preview.text, /unrelated|do not include/u);
    await submit(rig, session, preview);
    assert.equal(git(parent, 'diff', '--cached', '--name-only'), 'sibling/unrelated.txt');
    assert.equal(git(parent, 'show', 'HEAD:Demo/demo.txt'), 'partial');
    assert.equal(git(parent, 'show', 'HEAD:sibling/unrelated.txt'), 'only sibling');
    console.log('PASS · nested project history, partial staging refusal, isolated commit');
  } finally {
    await rig.dispose();
  }
}

async function firstCommit() {

  const rig = await createRig();
  const { alpha } = rig;

  try {
    initRepository(alpha, rig.empty);
    writeFileSync(join(alpha, 'later.txt'), 'keep staged\n');
    writeFileSync(join(alpha, 'intent.txt'), 'new working copy\n');
    writeFileSync(join(alpha, 'fresh.txt'), 'brand new\n');
    git(alpha, 'add', '--', 'later.txt');
    git(alpha, 'add', '--intent-to-add', '--', 'intent.txt');

    rig.create();
    const session = rig.change('session', '', { stage: '执行' });
    focus(rig, session);
    const files = ['intent.txt', 'fresh.txt'];
    const preview = await prepare(rig, { action: 'commit', files, message: 'initial' });
    assert.match(preview.text, /new working copy/u);
    assert.match(preview.text, /brand new/u);
    assert.doesNotMatch(preview.text, /keep staged/u);

    await submit(rig, session, preview);
    assert.equal(git(alpha, 'show', 'HEAD:intent.txt'), 'new working copy');
    assert.equal(git(alpha, 'show', 'HEAD:fresh.txt'), 'brand new');
    assert.equal(git(alpha, 'diff', '--cached', '--name-only'), 'later.txt');
    console.log('PASS · first commit preview includes intent-to-add text, unrelated staging retained');
  } finally {
    await rig.dispose();
  }
}

await sourceNavigation();
await verifyProject();
await nestedRepository();
await firstCommit();
