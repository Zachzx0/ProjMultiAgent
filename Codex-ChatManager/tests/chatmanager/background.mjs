import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { action } from './fixture.mjs';
import { createRig, task } from './rig.mjs';

function createProject(rig, path) {

  rig.service.leave('d', '切换项目');
  const input = { op: 'createProject', name: '独立记录', path, bNewFolder: false };
  const { current } = rig.service.handle('d', 'Codex', input);
  const { binding } = current;
  const command = action(binding, 'change', { action: 'new', requirement: '', name: '新需求', version: 0 });
  return rig.service.handle('d', 'Codex', command).current;
}

function desktopChange(rig, kind, extra) {

  const { current } = rig.service.handle('d', 'Codex', { op: 'read', binding: rig.editor });
  const { requirement, session } = current.library.focus;
  const version = current.library.book.version;
  const command = action(rig.editor, 'change', { action: kind, requirement, session, version, ...extra });
  return rig.service.handle('d', 'Codex', command).current;
}

async function standalone() {

  const rig = await createRig();

  try {
    const project = createProject(rig, '');
    rig.editor = project.binding;
    desktopChange(rig, 'ask', { text: '整理需求' });
    const { calls } = rig.provider;
    assert.match(calls[0].input, /未绑定目录/u);
    await calls[0].end('完成', '{"reply":"需求已整理"}');
    assert.equal(rig.service.hasPendingWork(), false);

    desktopChange(rig, 'ask', { text: '查询工程' });
    await calls[1].end('完成', '{"inspect":[{"kind":"status"}]}');
    assert.equal(calls.length, 2);
    const plan = desktopChange(rig, 'session', { stage: '计划' });
    const turns = plan.library.book.sessions[0].turns;
    assert.equal(turns[0].status, '完成');
    assert.match(turns[1].summary, /独立项目/u);
    desktopChange(rig, 'task', { task: task('不应执行', 'x.txt') });
    assert.throws(desktopChange.bind(null, rig, 'confirm', { codes: ['T01'] }), /独立项目/u);
    assert.equal(calls.length, 2);
    console.log('PASS 独立项目保留会话和计划，拒绝模型查询和文件任务');
  } finally {
    await rig.dispose();
  }
}

async function sharedRoot() {

  const rig = await createRig();

  try {
    const path = join(rig.alpha, 'same.txt');
    writeFileSync(path, '原文');
    const plan = rig.plan(rig.create(), [task('甲项目任务', 'same.txt')]);
    rig.confirm(plan, 'T01');
    const other = createProject(rig, rig.alpha);
    rig.editor = other.binding;
    assert.notEqual(other.project.id, rig.project);

    const second = desktopChange(rig, 'session', { stage: '计划' });
    const session = second.library.focus.session;
    desktopChange(rig, 'task', { task: task('乙项目同文件', 'same.txt') });
    desktopChange(rig, 'task', { task: task('乙项目其他文件', 'other.txt'), session });
    desktopChange(rig, 'confirm', { session, codes: ['T01'] });
    const active = desktopChange(rig, 'confirm', { session, codes: ['T02'] });
    const [same, otherFile] = active.library.book.jobs;
    assert.equal(same.status, '等待文件');
    assert.equal(otherFile.status, '执行中');
    const { calls } = rig.provider;
    assert.equal(calls.length, 2);
    await calls[0].propose('same.txt', '候选版本');
    rig.service.leave('v', '断线');
    rig.service.leave('d', '断线');
    writeFileSync(path, '外部修改');

    const deadline = Date.now() + 5000;

    while (rig.db.library.load(rig.project, rig.requirement).jobs[0].status !== '待复核') {
      assert.ok(Date.now() < deadline, '等待后台识别版本变化超时');
      await wait(50);
    }

    const owner = rig.db.library.load(rig.project, rig.requirement).jobs[0];
    assert.deepEqual(owner.protectedFiles, []);
    assert.match(owner.attempts[0].approval, /撤销/u);
    const waiting = rig.db.library.load(other.project.id, second.library.focus.requirement);
    assert.equal(waiting.jobs[0].status, '待复核');
    assert.equal(waiting.jobs[1].status, '执行中');
    assert.equal(calls[1].bCancelled, false);
    assert.equal(readFileSync(path, 'utf8'), '外部修改');
    assert.equal(rig.service.hasPendingWork(), true);
    console.log('PASS 共享目录跨项目并行和排队，断线后版本变化撤销授权并暂停复核');
  } finally {
    await rig.dispose();
  }
}

await standalone();
await sharedRoot();
