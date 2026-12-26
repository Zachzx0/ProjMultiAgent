import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixture.mjs';
import { createRig, openRig, task } from './rig.mjs';

const points = ['approved', 'sent', 'partial', 'review'];
const exitStatus = 23;

function stopAfterCommit(change, ...args) {

  change(...args);
  process.exit(exitStatus);
}

function createPending() {

  return { run: stopBeforeReceipt };
}

async function stopBeforeReceipt(_profile, _text, hooks) {

  hooks.beforeSend(randomUUID(), '');
  process.exit(exitStatus);
}

function stopAfterFirstFile(save, expected, path, ...args) {

  save(path, ...args);

  if (path === expected) {
    process.exit(exitStatus);
  }
}

// 每个中断点只在本脚本启动的隔离子进程生效。写入使用真实的临时项目和本机数据库。
async function interrupt(point) {

  const rig = await createRig();
  const root = rig.create();
  const plan = rig.plan(root, [task('双文件任务', 'first.txt\nsecond.txt'), task('同一范围', 'first.txt')]);
  const path = join(rig.alpha, 'first.txt');
  fs.writeFileSync(join(rig.root, 'run.json'), JSON.stringify({ requirement: rig.requirement, plan }));

  if (point === 'approved') {
    const { library } = rig.db;
    library.change = stopAfterCommit.bind(null, library.change.bind(library));
  } else if (point === 'sent') {
    rig.provider.create = createPending;
  }

  rig.confirm(plan, 'T01');
  const files = [
    { path: 'first.txt', operation: 'write', content: 'FIRST' },
    { path: 'second.txt', operation: 'write', content: 'SECOND' },
  ];
  await rig.provider.calls[0].end('完成', JSON.stringify({ files, summary: '双文件候选' }));

  if (point === 'partial') {
    fs.writeFileSync = stopAfterFirstFile.bind(null, fs.writeFileSync, path);
    syncBuiltinESMExports();
  }

  rig.control('T01', 'apply');
  rig.state('T01', '待验收');
  assert.equal(point, 'review');
  process.exit(exitStatus);
}

function executeChild(point) {

  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', point], {
    encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.equal(child.status, exitStatus, child.stderr);
  const match = /Fixture (.+)/u.exec(child.stdout);
  assert.ok(match);
  const root = match[1].trim();
  return { root, home: join(root, 'data'), alpha: join(root, '甲', 'Demo') };
}

async function recover(point) {

  const location = executeChild(point);
  const info = JSON.parse(fs.readFileSync(join(location.root, 'run.json'), 'utf8'));
  process.env.CHATMANAGER_HOME = location.home;
  const rig = await openRig(location);
  rig.requirement = info.requirement;
  rig.request({ op: 'focus', requirement: rig.requirement, session: '' });

  try {
    assert.equal(rig.read().desktops, 1);
    assert.equal(rig.read().editors, 1);
    const job = rig.job('T01');
    const owner = rig.session(job.owner);
    assert.deepEqual(owner.holds, ['后台重启']);
    assert.equal(rig.provider.calls.length, 0);
    const first = join(rig.alpha, 'first.txt');
    const second = join(rig.alpha, 'second.txt');

    if (point === 'approved') {
      rig.state('T01', '已暂停');
      assert.equal(job.attempts.length, 0);
      assert.equal(fs.existsSync(first), false);
      rig.change('control', job.owner, { operation: 'resume' });
      assert.equal(rig.provider.calls.length, 1);
    } else if (point === 'sent') {
      rig.state('T01', '待核对');
      assert.ok(owner.turns[0].bDispatched);
      assert.equal(owner.turns[0].round, '');
      rig.change('control', job.owner, { operation: 'resume' });
      assert.equal(rig.provider.calls.length, 0);
      assert.throws(rig.control.bind(rig, 'T01', 'refresh'), /核对现场/);
      rig.control('T01', 'verify');
      assert.equal(rig.session(job.owner).turns[0].status, '已核对');
      rig.state('T01', '已暂停');
    } else {
      assert.equal(fs.readFileSync(first, 'utf8'), 'FIRST');
      assert.equal(fs.existsSync(second), point === 'review');
      assert.equal(job.attempts.length, 1);
      assert.equal(job.protectedFiles.length, 2);
      rig.confirm(info.plan, 'T02');
      rig.state('T02', '等待文件');

      if (point === 'partial') {
        rig.state('T01', '待核对');
        rig.control('T01', 'verify');
        const attempt = rig.job('T01').attempts[0];
        const item = rig.request({
          op: 'query', kind: 'evidence', cursor: rig.read().library.focus.cursor, target: attempt.evidence,
        });
        assert.equal(attempt.prior.length, 1);
        assert.equal(item.lookup.evidence.files[1].to, 'delete');
        assert.equal(fs.existsSync(second), false);
      }

      rig.state('T01', '待验收');
      assert.equal(rig.provider.calls.length, 0);
      assert.throws(rig.control.bind(rig, 'T01', 'accept'), /暂停原因/);
      rig.change('control', job.owner, { operation: 'resume' });
      rig.state('T01', '待验收');
      assert.equal(rig.provider.calls.length, 0);
    }

    console.log('PASS 5.3 ·', point, 'process exited at checkpoint, no automatic replay');
  } finally {
    await rig.dispose();
  }
}

async function upgrade() {

  const location = await fixture();
  const original = await openRig(location);
  const root = original.create();
  const plan = original.plan(root, [task('旧版计划', 'keep.txt')]);
  original.change('confirm', plan);
  const requirement = original.requirement;
  const previous = original.book();
  await original.dispose();
  const { DatabaseSync } = await import('node:sqlite');
  const file = join(location.home, 'workspace.sqlite');
  const stored = new DatabaseSync(file);
  delete previous.jobs;

  for (const session of previous.sessions) {
    delete session.holds;
    delete session.turns;
    delete session.profile;
  }

  stored.prepare('UPDATE books SET document=? WHERE id=?').run(JSON.stringify(previous), requirement);
  stored.exec('DROP TABLE preferences; DROP TABLE appearance; DROP TABLE evidence; PRAGMA user_version=2');
  stored.close();
  const next = await openRig(location);

  try {
    next.requirement = requirement;
    next.request({ op: 'focus', requirement, session: plan });
    assert.equal(next.session(plan).confirmed.length, 1);
    assert.equal(next.session(plan).confirmed[0].tasks[0].text, '旧版计划');
    assert.deepEqual(next.session(plan).turns, []);
    assert.deepEqual(next.book().jobs, []);
    assert.deepEqual(next.read().agents.profiles, {});
    const files = fs.readdirSync(location.home);

    for (const name of files) {
      if (name.startsWith('before-v3-')) {
        const old = new DatabaseSync(join(location.home, name), { readOnly: true });
        assert.equal(old.prepare('PRAGMA user_version').get().user_version, 2);
        assert.deepEqual(JSON.parse(old.prepare('SELECT document FROM books').get().document), previous);
        old.close();
      }
    }

    assert.equal(files.filter(isCopy).length, 1);
    assert.equal(next.provider.calls.length, 0);
    console.log('PASS 5.5 · v2 data, v3 migration backup, no provider replay');
  } finally {
    await next.dispose();
  }
}

function isCopy(file) {

  return file.startsWith('before-v3-');
}

if (process.argv[2] === '--child') {
  assert.ok(points.includes(process.argv[3]));
  await interrupt(process.argv[3]);
} else {
  for (const point of points) {
    await recover(point);
  }

  await upgrade();
}
