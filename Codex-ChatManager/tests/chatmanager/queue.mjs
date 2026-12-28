import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, linkSync } from 'node:fs';
import { join } from 'node:path';
import { agy, codex, createRig, task } from './rig.mjs';

async function branches() {

  const rig = await createRig();
  const first = rig.create();

  try {
    rig.request({ op: 'defaults', id: randomUUID(), version: 3, stage: '讨论', profile: agy });
    const second = rig.change('session', '', { stage: '讨论' });
    assert.deepEqual(rig.session(second).profile, agy);
    assert.deepEqual(rig.session(first).profile, codex);
    rig.change('send', first, { text: '仅父会话可见的原始记录' });
    rig.change('send', second, { text: '禁止进入兄弟材料' });
    const child = rig.change('fork', first, { profile: agy, quote: '主动交给新工具' });
    rig.change('ask', child, { text: '给我建议' });
    const [call] = rig.provider.calls;
    assert.ok(call.input.includes('主动交给新工具'));
    assert.doesNotMatch(call.input, /原始记录|禁止进入/);
    assert.throws(rig.change.bind(rig, 'configure', child, { profile: codex }), /新建子会话/);
    await call.end('完成', JSON.stringify({ reply: '一条建议', conclusion: '已选结论' }));
    assert.equal(rig.session(child).messages.at(-1).kind, '结论');
    const wrong = { ...agy, effort: '超高' };
    assert.throws(rig.change.bind(rig, 'configure', child, { profile: wrong }), /推理强度/);
    const orphan = { ...agy, model: 'missing' };
    assert.throws(rig.change.bind(rig, 'configure', child, { profile: orphan }), /没有提供/);
    const next = rig.change('fork', child, { profile: codex });
    assert.equal(rig.session(next).stage, '讨论');
    const plan = rig.plan(child, []);
    rig.change('ask', plan, { text: '补充计划' });
    const tasks = [{ text: '添加文件', files: 'file.txt', acceptance: '内容正确' }];
    await rig.provider.calls[1].end('完成', JSON.stringify({ reply: '已补充', tasks }));
    assert.equal(rig.session(plan).plan.tasks.length, 1);
    const fork = rig.change('fork', plan, { profile: agy });
    assert.equal(rig.session(fork).plan.tasks.length, 0);
    assert.equal(rig.session(fork).confirmed.length, 0);
    assert.equal(rig.session(rig.change('fork', fork, { profile: codex })).stage, '计划');
    console.log('PASS 3.1–3.3 · defaults, unsupported model/effort, branch handoff, draft and original profiles');
  } finally {
    await rig.dispose();
  }
}

async function queues() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;
  const path = join(rig.alpha, 'a.txt');
  writeFileSync(path, '保留用户原改动\n');

  try {
    const plan = rig.plan(root, [
      task('前置', 'a.txt'), task('后置', 'b.txt', ['T01']), task('独立', 'c.txt'),
      task('冲突', 'a.txt'), task('未授权', 'd.txt'),
    ]);
    const command = rig.command('confirm', plan, { codes: ['T01', 'T02'] });
    const first = rig.request(command).receipt;
    assert.equal(rig.request(command).receipt, first);
    assert.equal(calls.length, 1);
    assert.equal(rig.session(plan).confirmed[0].tasks.length, 2);
    assert.equal(rig.session(plan).plan.tasks.length, 5);
    assert.ok(!calls[0].input.includes('未授权'));
    assert.throws(rig.confirm.bind(rig, plan, 'T01'), /已有负责/);
    rig.confirm(plan, 'T03');
    rig.confirm(plan, 'T04');
    assert.equal(calls.length, 2);
    rig.state('T01', '执行中');
    rig.state('T03', '执行中');
    rig.state('T04', '等待文件');
    await calls[0].propose('a.txt', '保留用户原改动\n新内容');
    rig.state('T01', '等待授权');
    const attempt = rig.job('T01').attempts[0];
    const approve = rig.command('control', first, {
      operation: 'apply', target: 'T01', attempt: attempt.id, token: attempt.evidence,
    });
    const late = { ...approve, id: randomUUID(), binding: rig.editor, operation: 'deny' };
    assert.equal(readFileSync(path, 'utf8'), '保留用户原改动\n');
    rig.request(approve);
    rig.request(approve);
    assert.throws(rig.service.handle.bind(rig.service, 'd', 'Codex', late), /另一端/);
    rig.state('T01', '待验收');
    assert.equal(readFileSync(path, 'utf8'), '保留用户原改动\n新内容');
    assert.throws(rig.change.bind(rig, 'trash', first), /验收/);
    assert.throws(rig.control.bind(rig, 'T01', 'skip'), /状态/);
    assert.throws(rig.change.bind(rig, 'fork', first, { codes: ['T01'], profile: agy }), /处置/);
    const stale = rig.command('control', first, {
      operation: 'accept', target: 'T01', attempt: attempt.id, token: attempt.evidence,
    });
    writeFileSync(path, '外部修改');
    assert.throws(rig.request.bind(rig, stale), /磁盘/);
    rig.control('T01', 'refresh');
    rig.state('T01', '待验收');
    const id = rig.job('T01').attempts[0].evidence;
    assert.notEqual(id, attempt.evidence);
    const proof = rig.request({ op: 'query', cursor: rig.read().library.focus.cursor, kind: 'evidence', target: id });
    assert.equal(proof.lookup.evidence.files[0].after, '外部修改');
    rig.control('T01', 'reject', { text: '补充文件' });
    rig.state('T01', '需返工');
    rig.control('T01', 'retry');
    assert.equal(calls.length, 3);
    assert.match(calls[2].input, /外部修改/);
    assert.match(calls[2].input, /补充文件/);
    await calls[2].propose('a.txt', '外部修改与补充');
    rig.control('T01', 'apply');
    assert.throws(rig.request.bind(rig, { ...stale, version: rig.book().version, id: randomUUID() }), /尝试/);
    assert.equal(calls.length, 3);
    rig.control('T01', 'accept');
    assert.equal(calls.length, 4);
    rig.state('T02', '执行中');
    rig.state('T04', '待复核');
    rig.state('T03', '执行中');
    rig.control('T01', 'retry');
    assert.ok(calls[3].bCancelled);
    assert.ok(!calls[1].bCancelled);
    await calls[3].end('已暂停', '中断');
    rig.state('T02', '已暂停');
    assert.equal(calls.length, 5);
    assert.equal(rig.job('T01').attempts.length, 3);
    assert.equal(rig.book().jobs.length, 4);
    console.log('PASS 3.4, 4.1, 4.3, 4.5–4.6, 4.10–4.11 · concurrent queues, authorization, stale file & acceptance, retry and dependent stop');
  } finally {
    await rig.dispose();
  }
}

async function transfer() {

  const rig = await createRig();
  const parent = rig.create();
  const { calls } = rig.provider;

  try {
    const plan = rig.plan(parent, [task('转交', 'one.txt'), task('保留', 'two.txt')]);
    const run = rig.confirm(plan, 'T01', 'T02');
    rig.change('disable', run);
    rig.state('T01', '正在暂停');
    assert.equal(calls[0].bCancelled, true);
    await calls[0].end('已暂停', '中断回执');
    rig.state('T01', '已暂停');
    rig.change('enable', run);
    assert.equal(calls.length, 1);
    rig.change('control', run, { operation: 'resume' });
    assert.equal(calls.length, 2);
    const next = rig.change('fork', run, { codes: ['T01'], profile: agy });
    assert.ok(calls[1].bCancelled);
    assert.equal(rig.job('T01').owner, run);
    assert.equal(rig.job('T01').transfer, next);
    await calls[1].end('已暂停', '中断回执');
    assert.equal(rig.job('T01').owner, next);
    assert.equal(rig.job('T02').owner, run);
    assert.equal(calls.length, 3);
    rig.change('control', next, { operation: 'resume' });
    assert.equal(calls[3].profile.tool, 'Antigravity');
    const back = rig.change('fork', next, { codes: ['T01'], profile: codex });
    await calls[3].end('待核对', '失联');
    assert.equal(rig.job('T01').owner, next);
    rig.state('T01', '待核对');
    rig.control('T01', 'verify');
    assert.equal(rig.job('T01').owner, back);
    rig.change('control', back, { operation: 'resume' });
    rig.control('T01', 'continue');
    assert.equal(calls.length, 5);
    rig.service.leave('v', '测试关窗');
    assert.equal(calls[4].bCancelled, false);
    rig.service.handle('d', 'Codex', { op: 'leave', binding: rig.editor });
    assert.equal(calls[4].bCancelled, false);
    assert.equal(calls[2].bCancelled, false);
    await calls[4].propose('one.txt', '离线结果一');
    await calls[2].propose('two.txt', '离线结果二');
    rig.connect();
    rig.request({ op: 'focus', requirement: rig.requirement, session: back });
    rig.state('T01', '等待授权');
    rig.state('T02', '等待授权');
    assert.equal(calls.length, 5);
    console.log('PASS 4.7–4.8, 5.1–5.2 · disabled, selected handoff, lost receipt, last leave and manual reconnect');
  } finally {
    await rig.dispose();
  }
}

async function scopes() {

  const rig = await createRig();
  const root = rig.create();
  const { calls } = rig.provider;

  try {
    const linked = join(rig.alpha, 'linked');
    writeFileSync(linked, '原始文本');
    linkSync(linked, join(rig.alpha, 'alias'));
    mkdirSync(join(rig.alpha, 'dir'));
    const plan = rig.plan(root, [
      task('新建', 'dir/new.txt'), task('占用', 'other.txt'), task('目录', 'dir/'),
      task('越界', '../escape'), task('保护', '.git/config'), task('链接', 'alias'),
    ]);

    for (const code of ['T04', 'T05', 'T06']) {
      assert.throws(rig.confirm.bind(rig, plan, code), /路径|保护|链接/);
    }

    rig.confirm(plan, 'T01');
    rig.confirm(plan, 'T02');
    rig.confirm(plan, 'T03');
    rig.state('T03', '等待文件');
    await calls[0].propose('other.txt', '越界');
    rig.state('T01', '待确认范围');
    rig.state('T03', '等待文件');
    assert.ok(!existsSync(join(rig.alpha, 'other.txt')));
    rig.control('T01', 'decline');
    assert.deepEqual(rig.job('T01').scope, ['dir/new.txt']);
    rig.control('T01', 'retry');
    const owner = rig.job('T03').owner;
    rig.change('control', owner, { operation: 'pause' });
    assert.equal(calls.length, 3);
    await calls[2].propose('other.txt', '越界');
    rig.control('T01', 'expand');
    rig.state('T01', '等待文件');
    await calls[1].propose('other.txt', '独立变更');
    rig.control('T02', 'deny');
    rig.state('T01', '执行中');
    assert.ok(!existsSync(join(rig.alpha, 'other.txt')));
    await calls[3].propose('other.txt', '已核准');
    rig.request({ op: 'buffers', paths: [join(rig.alpha, 'other.txt')] });
    assert.throws(rig.control.bind(rig, 'T01', 'apply'), /未保存/);
    rig.request({ op: 'buffers', paths: [] });
    rig.control('T01', 'apply');
    rig.control('T01', 'accept');
    assert.equal(readFileSync(join(rig.alpha, 'other.txt'), 'utf8'), '已核准');
    console.log('PASS 4.3–4.4 · traversal, protected directories, hard link, parent directory conflict, extension denied/accepted, dirty buffer');
  } finally {
    await rig.dispose();
  }
}

await branches();
await queues();
await transfer();
await scopes();
