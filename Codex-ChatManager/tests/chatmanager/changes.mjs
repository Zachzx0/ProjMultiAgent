import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agy, createRig, task } from './rig.mjs';

function revision(rig, operation, codes = []) {

  const current = rig.book().revision;
  const target = current ? current.id : '';
  return rig.change('revision', '', { operation, codes, target });
}

async function explicitLaunch() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [task('前置', 'a.mjs'), task('后续', 'b.txt', ['T01'])]);
    const run = rig.change('session', '', { stage: '执行' });
    assert.equal(calls.length, 0);
    rig.change('ask', run, { text: '也许要执行 T01' });
    await calls[0].end('完成', '普通说明');
    assert.equal(rig.book().jobs.length, 0);
    assert.throws(rig.change.bind(rig, 'ask', run, { text: '请执行 T01' }), /尚未确认/);
    assert.equal(calls.length, 1);

    for (const needs of [['T01'], ['T02'], ['T98']]) {
      const invalid = task('错误依赖', 'a.mjs', needs, 'T01');
      assert.throws(rig.change.bind(rig, 'task', plan, { task: invalid }), /循环|同一需求/);
    }

    const other = rig.plan(root, [task('外部依赖', 'x.txt', ['T02'])]);
    const cyclic = task('跨计划循环', 'a.mjs', ['T03'], 'T01');
    assert.throws(rig.change.bind(rig, 'task', plan, { task: cyclic }), /循环/);
    assert.notEqual(other, plan);
    rig.change('confirm', plan);
    assert.equal(calls.length, 1);
    rig.change('ask', run, { text: '请执行 T01、T02' });
    assert.equal(calls.length, 2);
    assert.equal(rig.job('T01').owner, run);
    const path = join(rig.alpha, 'a.mjs');
    await calls[1].propose('a.mjs', 'export const answer = 42;\n');
    rig.control('T01', 'apply');
    const check = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8', windowsHide: true });
    assert.equal(check.status, 0, check.stderr);
    assert.equal(existsSync(join(rig.alpha, '.git')), false);
    rig.state('T01', '待验收');
    assert.equal(calls.length, 2);
    const attempt = rig.job('T01').attempts.at(-1);
    const data = rig.command('control', run, {
      operation: 'accept', target: 'T01', attempt: attempt.id, token: attempt.evidence, text: '本机语法检查通过',
    });
    const second = { ...data, id: randomUUID() };
    rig.service.handle('d', 'Codex', { ...data, binding: rig.editor });
    assert.throws(rig.request.bind(rig, second), /另一端/);
    assert.equal(calls.length, 3);
    rig.state('T02', '执行中');
    writeFileSync(path, 'export const answer = 99;\n');
    rig.control('T01', 'retry');
    await calls[2].end('已暂停', '停止');
    rig.state('T01', '待复核');
    rig.control('T01', 'refresh');
    rig.control('T01', 'continue');
    assert.match(calls[3].input, /99/);
    console.log('PASS 4.2, 4.5–4.6 · independent launch, cyclic graph, syntax check, cross-host acceptance, stale rework');
  } finally {
    await rig.dispose();
  }
}

async function changeScope() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [
      task('目标', 'first.txt'), task('原有暂停', 'second.txt'), task('末项', 'last.txt', ['T01', 'T02']),
      task('不受局部影响', 'other.txt'), task('尚未启动', 'new.txt'),
    ]);
    rig.confirm(plan, 'T01', 'T02');
    rig.control('T02', 'hold');
    rig.confirm(plan, 'T03');
    rig.confirm(plan, 'T04');
    assert.equal(calls.length, 2);
    revision(rig, 'begin', ['T01']);
    assert.deepEqual(rig.book().revision.scope, ['T01', 'T03']);
    assert.ok(calls[0].bCancelled);
    assert.ok(!calls[1].bCancelled);
    await calls[0].end('已暂停', '明确范围');
    revision(rig, 'abandon');
    assert.equal(calls.length, 2);
    revision(rig, 'original');
    assert.equal(calls.length, 3);
    rig.state('T02', '已暂停');
    rig.state('T03', '等待依赖');
    revision(rig, 'begin');
    assert.ok(calls[1].bCancelled);
    assert.ok(calls[2].bCancelled);
    assert.throws(rig.confirm.bind(rig, plan, 'T05'), /整个需求/);
    assert.throws(revision.bind(null, rig, 'replace'), /中断/);
    await calls[1].end('已暂停', '全需求');
    await calls[2].end('已暂停', '全需求');
    rig.change('task', plan, { task: task('替换后的目标', 'first.txt', [], 'T01') });
    assert.equal(rig.book().revision.bWhole, true);
    revision(rig, 'replace');
    assert.equal(calls.length, 3);
    rig.state('T01', '已暂停');
    assert.equal(rig.job('T01').task.version, 2);
    assert.equal(rig.session(plan).confirmed[0].tasks[0].text, '目标');
    rig.control('T01', 'continue');
    assert.match(calls[3].input, /替换后的目标/);
    rig.state('T02', '已暂停');
    rig.state('T04', '已暂停');
    console.log('PASS 4.9 · partial and whole change, manual pauses, abandon, version replacement');
  } finally {
    await rig.dispose();
  }
}

async function linkedDecision() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, []);
    const decision = { state: '已确认', text: '限定颜色为绿色', bPublic: false };
    rig.change('decision', plan, decision);
    const id = rig.book().decisions[0].id;
    const item = { ...task('背景', 'color.txt'), decisions: [id] };
    rig.change('task', plan, { task: item });
    const run = rig.change('confirm', plan);
    rig.change('decision', plan, { ...decision, text: '限定颜色为蓝色', target: id });
    assert.throws(rig.change.bind(rig, 'launch', run, { codes: ['T01'] }), /决定已变更/);
    rig.confirm(plan, 'T01');
    assert.match(calls[0].input, /蓝色/);
    assert.doesNotMatch(calls[0].input, /绿色/);
    rig.change('rename', '', { name: '更名', description: rig.book().description });
    assert.ok(!calls[0].bCancelled);
    rig.change('decision', plan, { ...decision, target: id });
    assert.ok(calls[0].bCancelled);
    assert.deepEqual(rig.book().revision.scope, ['T01']);
    console.log('PASS 4.9 · frozen decisions, changed decision invalidation, title-only edit');
  } finally {
    await rig.dispose();
  }
}

async function lateReply() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [task('迟到结果', 'late.txt'), task('待验收后续', 'next.txt')]);
    const run = rig.confirm(plan, 'T01', 'T02');
    rig.service.leave('d', '关闭面板');
    assert.ok(!calls[0].bCancelled);
    rig.service.leave('v', '最后断开');
    assert.equal(calls[0].bCancelled, false);
    assert.equal(rig.service.hasPendingWork(), true);
    await calls[0].propose('late.txt', '迟到的结果');
    assert.equal(rig.service.hasPendingWork(), true);
    rig.connect();
    rig.request({ op: 'focus', requirement: rig.requirement, session: run });
    const job = rig.job('T01');
    const prior = job.attempts[0];
    assert.ok(prior.evidence);
    assert.equal(prior.approval, '');
    assert.equal(rig.session(run).turns[0].status, '完成');
    rig.state('T01', '等待授权');
    rig.change('control', run, { operation: 'pause' });
    rig.state('T01', '已暂停');
    assert.match(rig.job('T01').attempts[0].approval, /撤销/);
    assert.throws(rig.control.bind(rig, 'T01', 'apply'), /暂停/);
    assert.equal(calls.length, 1);
    rig.change('control', run, { operation: 'resume' });
    assert.equal(calls.length, 2);
    await calls[1].propose('late.txt', '新的结果');
    const stale = { operation: 'apply', target: 'T01', attempt: prior.id, token: prior.evidence };
    assert.throws(rig.change.bind(rig, 'control', run, stale), /尝试/);
    const file = join(rig.alpha, 'late.txt');
    assert.ok(!existsSync(file));
    rig.control('T01', 'apply');
    assert.equal(readFileSync(file, 'utf8'), '新的结果');
    rig.control('T01', 'accept');
    assert.equal(calls.length, 3);
    rig.service.leave('v', '验收后立即断开');
    assert.equal(calls[2].bCancelled, false);
    await calls[2].propose('next.txt', '后续候选');
    rig.connect();
    rig.request({ op: 'focus', requirement: rig.requirement, session: run });
    rig.state('T01', '已验收');
    rig.state('T02', '等待授权');
    assert.equal(calls.length, 3);
    rig.control('T02', 'apply');
    assert.equal(rig.service.hasPendingWork(), true);
    rig.control('T02', 'accept');
    assert.equal(rig.service.hasPendingWork(), false);
    console.log('PASS 5.4 · disconnect retains candidate, manual pause revokes it, acceptance releases idle gate');
  } finally {
    await rig.dispose();
  }
}

async function renameAndExclusive() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const from = join(rig.alpha, 'from.txt');
    const to = join(rig.alpha, 'to.txt');
    writeFileSync(from, '保留内容');
    const plan = rig.plan(root, [
      task('重命名', 'from.txt → to.txt'), task('同一目标', 'to.txt'), task('独占项目', 'other.txt'),
    ]);
    rig.confirm(plan, 'T01');
    rig.confirm(plan, 'T02');
    rig.change('confirm', plan, { codes: ['T03'], bExclusive: true });
    rig.state('T02', '等待文件');
    rig.state('T03', '等待文件');
    assert.equal(calls.length, 1);
    await calls[0].end('完成', JSON.stringify({
      summary: '重命名', files: [
        { path: 'from.txt', operation: 'delete', content: '' },
        { path: 'to.txt', operation: 'write', content: '保留内容' },
      ],
    }));
    rig.control('T01', 'apply');
    assert.equal(readFileSync(to, 'utf8'), '保留内容');
    assert.ok(!existsSync(from));
    rig.state('T03', '等待文件');
    rig.control('T01', 'accept');
    rig.state('T02', '待复核');
    rig.state('T03', '执行中');
    renameSync(to, from);
    assert.throws(rig.service.handle.bind(rig.service, 'test', 'VS Code', { op: 'workspace', path: rig.home }), /本机数据/);
    console.log('PASS 4.3–4.4 · rename source/target, exclusive project, backend data excluded');
  } finally {
    await rig.dispose();
  }
}

async function assistantLinks() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, []);
    const decision = { state: '已确认', text: '颜色限制', bPublic: false };
    rig.change('decision', root, { ...decision, text: '不可自动附加的私有决定' });
    rig.change('decision', plan, decision);
    const id = rig.book().decisions.at(-1).id;
    rig.change('ask', plan, { text: '补充计划' });
    assert.match(calls[0].input, /颜色限制/);
    assert.doesNotMatch(calls[0].input, /不可自动附加/);
    const first = { text: '调整背景', files: 'bg.txt', acceptance: '检查颜色', decisions: [id] };
    const bad = { text: '无效依赖', needs: ['T99'] };
    await calls[0].end('完成', JSON.stringify({ reply: '草稿', tasks: [first, bad] }));
    assert.equal(rig.session(plan).plan.tasks.length, 0);
    assert.equal(rig.session(plan).turns[0].status, '失败');
    rig.change('ask', plan, { text: '只保留第一项' });
    await calls[1].end('完成', JSON.stringify({ reply: '计划', tasks: [first] }));
    assert.deepEqual(rig.session(plan).plan.tasks[0].decisions, [id]);
    const owner = rig.confirm(plan, 'T01');
    const run = rig.change('session', '', { stage: '执行' });
    const other = rig.change('session', '', { stage: '执行', profile: agy });
    assert.throws(rig.control.bind(rig, 'T01', 'transfer', { recipient: other }), /子会话/);
    assert.throws(rig.control.bind(rig, 'T01', 'transfer', { recipient: plan }), /执行会话/);
    rig.control('T01', 'transfer', { recipient: run });
    assert.equal(rig.job('T01').owner, owner);
    await calls[2].end('已暂停', '移交');
    assert.equal(rig.job('T01').owner, run);
    assert.equal(calls.length, 3);
    rig.request({ op: 'focus', requirement: rig.requirement, session: run });
    const input = { op: 'context', cursor: rig.read().library.focus.cursor, kind: 'materials' };
    const hits = rig.request(input).lookup.hits;
    assert.match(JSON.stringify(hits), /调整背景/);
    rig.change('control', run, { operation: 'resume' });
    assert.match(calls[3].input, /颜色限制/);
    assert.doesNotMatch(calls[3].input, /不可自动附加/);
    console.log('PASS 3.3, 4.2, 4.8 · automatic decision links, invalid batch refused, manual reassignment and scoped context');
  } finally {
    await rig.dispose();
  }
}

async function protectNewFiles() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;
  const folder = join(rig.alpha, 'target');

  try {
    mkdirSync(folder);
    const plan = rig.plan(root, [
      task('新增文件', 'target/new.txt'), task('同轮创建目录', 'nested/a.txt\nnested/b.txt'),
      task('内容限制', 'large.txt\nadded.txt'), task('相互覆盖', 'collision\ncollision/child.txt'),
    ]);
    rig.confirm(plan, 'T01');
    await calls[0].propose('target/new.txt', '不可写入替换后的目录');
    renameSync(folder, join(rig.alpha, 'previous'));
    mkdirSync(folder);
    assert.throws(rig.control.bind(rig, 'T01', 'apply'), /父目录/);
    assert.ok(!existsSync(join(folder, 'new.txt')));
    rig.control('T01', 'deny');

    rig.confirm(plan, 'T02');
    const files = [
      { path: 'nested/a.txt', operation: 'write', content: 'A' },
      { path: 'nested/b.txt', operation: 'write', content: 'B' },
    ];
    await calls[1].end('完成', JSON.stringify({ summary: '批量新建', files }));
    rig.control('T02', 'apply');
    rig.control('T02', 'accept');
    assert.equal(readFileSync(join(rig.alpha, 'nested/b.txt'), 'utf8'), 'B');

    writeFileSync(join(rig.alpha, 'large.txt'), 'x'.repeat(96000));
    rig.confirm(plan, 'T03');
    await calls[2].propose('added.txt', '另'.repeat(29000));
    rig.state('T03', '失败');
    assert.match(rig.job('T03').reason, /180 KB/);
    rig.control('T03', 'retry');
    await calls[3].propose('added.txt', String.fromCharCode(0xd800));
    assert.match(rig.job('T03').reason, /UTF-8/);
    assert.ok(!existsSync(join(rig.alpha, 'added.txt')));

    rig.confirm(plan, 'T04');
    await calls[4].end('完成', JSON.stringify({
      summary: '路径冲突', files: [
        { path: 'collision', operation: 'write', content: 'A' },
        { path: 'collision/child.txt', operation: 'write', content: 'B' },
      ],
    }));
    rig.state('T04', '失败');
    assert.match(rig.job('T04').reason, /文件和目录/);
    assert.ok(!existsSync(join(rig.alpha, 'collision')));
    console.log('PASS 4.3, 4.6 · replaced parent, nested writes, total bytes, malformed text and invalid file/directory pair');
  } finally {
    await rig.dispose();
  }
}

async function reworkConflict() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [
      task('先写入再返工', 'first.txt'), task('保护其他文件', 'other.txt'), task('变更中的依赖', 'last.txt', ['T02']),
    ]);
    rig.confirm(plan, 'T01');
    rig.confirm(plan, 'T02');
    await calls[0].propose('first.txt', '初始结果');
    rig.control('T01', 'apply');
    rig.control('T01', 'reject');
    rig.control('T01', 'retry');
    await calls[2].propose('other.txt', '请求扩展');
    rig.control('T01', 'expand');
    rig.state('T01', '等待文件');
    rig.control('T01', 'hold');
    assert.throws(rig.control.bind(rig, 'T01', 'refresh'), /保护/);
    assert.equal(rig.job('T01').protectedFiles.length, 1);
    await calls[1].propose('other.txt', '独立结果');
    rig.control('T02', 'apply');
    rig.control('T02', 'accept');
    revision(rig, 'begin', ['T02']);
    rig.confirm(plan, 'T03');
    rig.state('T03', '等待依赖');
    revision(rig, 'abandon');
    rig.state('T03', '等待依赖');
    revision(rig, 'original');
    rig.state('T03', '执行中');
    rig.control('T01', 'refresh');
    rig.state('T01', '待验收');
    console.log('PASS 4.4, 4.9 · rework cannot take a concurrent claim, pending revision blocks new dependent tasks');
  } finally {
    await rig.dispose();
  }
}

async function downstreamReview() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [
      task('原任务', 'source.txt'), task('关联成果', 'linked.txt', ['T01']), task('不能越过验收', 'independent.txt'),
    ]);
    rig.confirm(plan, 'T01', 'T02', 'T03');
    await calls[0].propose('source.txt', '第一版');
    rig.control('T01', 'apply');
    rig.control('T01', 'accept');
    await calls[1].propose('linked.txt', '保留成果');
    rig.control('T02', 'apply');

    for (const version of ['第二版', '第三版']) {
      rig.control('T01', 'retry');

      if (version === '第三版') {
        rig.control('T03', 'continue');
      }

      rig.state('T01', '执行中');
      rig.state('T02', '待复核');
      rig.state('T03', '待执行');
      assert.throws(rig.control.bind(rig, 'T02', 'refresh'), /上游/);
      await calls.at(-1).propose('source.txt', version);
      rig.control('T01', 'apply');
      rig.control('T01', 'accept');
      rig.state('T03', '待执行');
      rig.control('T02', 'refresh');
      rig.state('T02', '待验收');
      assert.equal(rig.job('T02').attempts.length, 1);
      assert.equal(readFileSync(join(rig.alpha, 'linked.txt'), 'utf8'), '保留成果');

      if (version === '第二版') {
        rig.control('T03', 'hold');
      }

      rig.control('T02', 'accept');
    }

    rig.state('T03', '执行中');
    assert.equal(calls.length, 5);
    console.log('PASS 4.11 · retry upstream before a downstream review, revalidate existing result without another model call');
  } finally {
    await rig.dispose();
  }
}

async function conflictingRework() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [task('上游文件', 'one.txt'), task('下游复用', 'one.txt', ['T01'])]);
    rig.confirm(plan, 'T01', 'T02');
    await calls[0].propose('one.txt', '已验收');
    rig.control('T01', 'apply');
    rig.control('T01', 'accept');
    rig.control('T02', 'refresh');
    rig.control('T02', 'continue');
    await calls[1].propose('one.txt', '下游改动尚未验收');
    rig.control('T02', 'apply');
    assert.throws(rig.control.bind(rig, 'T01', 'retry'), /下游 T02/);
    rig.state('T01', '已验收');
    rig.state('T02', '待验收');
    assert.equal(calls.length, 2);
    console.log('PASS 4.10–4.11 · overlapping downstream writes cannot be reclaimed by retry');
  } finally {
    await rig.dispose();
  }
}

async function resolveMutualWait() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(root, [task('甲', 'a.txt'), task('乙', 'b.txt')]);
    rig.confirm(plan, 'T01');
    rig.confirm(plan, 'T02');
    await calls[0].propose('a.txt', '甲');
    await calls[1].propose('b.txt', '乙');

    for (const code of ['T01', 'T02']) {
      rig.control(code, 'apply');
      rig.control(code, 'reject');
      rig.control(code, 'retry');
    }

    await calls[2].propose('b.txt', '甲扩展');
    await calls[3].propose('a.txt', '乙扩展');
    rig.control('T01', 'expand');
    rig.control('T02', 'expand');
    rig.state('T01', '等待文件');
    rig.state('T02', '等待文件');
    assert.match(rig.job('T01').reason, /撤回/);
    rig.change('task', plan, { task: task('错误撤回', 'b.txt', [], 'T01') });
    assert.throws(revision.bind(null, rig, 'replace'), /尚未验收/);
    rig.change('task', plan, { task: task('撤回扩展', 'a.txt', [], 'T01') });
    revision(rig, 'replace');
    rig.control('T01', 'continue');
    rig.control('T01', 'refresh');
    rig.control('T01', 'accept');
    rig.state('T02', '执行中');
    assert.equal(readFileSync(join(rig.alpha, 'a.txt'), 'utf8'), '甲');
    assert.equal(readFileSync(join(rig.alpha, 'b.txt'), 'utf8'), '乙');
    console.log('PASS 4.4, 4.9 · mutual expansion wait resolved without releasing unreviewed files');
  } finally {
    await rig.dispose();
  }
}

await downstreamReview();
await conflictingRework();
await resolveMutualWait();
await protectNewFiles();
await reworkConflict();
await assistantLinks();
await explicitLaunch();
await changeScope();
await linkedDecision();
await lateReply();
await renameAndExclusive();
