import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { action, fixture, runtime } from './fixture.mjs';
import { setup } from './project-fixture.mjs';

function named(tool, item) {

  return item.tool === tool;
}

function selected(id, item) {

  return item.id === id;
}

async function profileOf(agent, binding, tool) {

  const deadline = Date.now() + 60000;
  await agent.request({ op: 'probe', binding, tool });
  let capability;

  do {
    await wait(400);
    const view = await agent.request({ op: 'read', binding });
    capability = view.current.agents.available.find(named.bind(null, tool));
    assert.ok(Date.now() < deadline, tool + ' 检测超时');
  } while (capability.status === '检测中');

  assert.equal(capability.status, '就绪', capability.error);
  const item = capability.models.find(selected.bind(null, capability.preferred)) ?? capability.models[0];
  const effort = item.efforts.includes('low') ? 'low' : item.preferred;
  return { tool, effort, model: item.id, mode: 'default' };
}

async function untilAnswered(agent, binding, session) {

  // 一轮可包含多次独立模型请求。单次调用由服务在五分钟后中断。
  const deadline = Date.now() + 960000;
  let node;
  let turn;

  do {
    await wait(600);
    const view = await agent.request({ op: 'read', binding });
    node = view.current.library.book.sessions.find(selected.bind(null, session));
    turn = node.turns.at(-1);
    assert.ok(Date.now() < deadline, '未等到模型回复，当前阶段 ' + node.stage + '，状态 ' + turn.status);
  } while (['准备中', '运行中'].includes(turn.status));

  assert.equal(turn.status, '完成', turn.summary.slice(0, 200));
  return { node, turn };
}

async function ask(location, agent, binding, profile, stage) {

  const requirement = '';
  const name = profile.tool + ' · ' + stage;
  const initial = action(binding, 'change', { action: 'new', requirement, version: 0, name, profile });
  let view = await agent.request(initial);
  let book = view.current.library.book;

  if (stage !== '讨论') {
    const create = action(binding, 'change', {
      action: 'session', requirement: book.id, version: book.version, session: '', stage, profile,
    });
    view = await agent.request(create);
    book = view.current.library.book;
  }

  const session = view.current.library.focus.session;
  const label = 'CM' + randomUUID().replaceAll('-', '').slice(0, 10);
  await writeFile(join(location.alpha, 'src/marker.txt'), label);
  const text = '请实际读取当前项目 src/marker.txt，再查 Git 状态。简短回答该文件完整内容和当前分支名。不需要修改或创建任务。';
  await agent.request(action(binding, 'change', { action: 'ask', requirement: book.id, version: book.version, session, text }));
  const { node, turn } = await untilAnswered(agent, binding, session);
  const answer = node.messages.at(-1).text;
  console.log(name, profile.model, turn.status, turn.inspections, answer.slice(0, 180));
  assert.ok(turn.inspections.includes('read src/marker.txt'));
  assert.ok(turn.inspections.includes('status'));
  assert.ok(answer.includes(label));
  assert.match(answer, /main/u);
  assert.equal(node.runs, undefined);
}

async function verify(location, tool) {

  const agent = await location.Channel.open('VS Code', runtime, process.execPath);

  try {
    const monitor = await agent.request({ op: 'workspace', path: location.alpha });
    const { binding } = monitor.current;
    const profile = await profileOf(agent, binding, tool);

    for (const stage of ['讨论', '计划', '执行']) {
      await ask(location, agent, binding, profile, stage);
    }
  } finally {
    agent.close();
  }
}

if (process.argv.includes('--live')) {
  for (const tool of ['Codex', 'Antigravity']) {
    if (process.argv.includes('--only')) {
      if (!process.argv.includes(tool)) {
        continue;
      }
    }

    const location = await fixture();
    setup(location);

    try {
      await verify(location, tool);
    } catch (error) {
      console.error(tool, error);
      process.exitCode = 1;
    }
  }
}
