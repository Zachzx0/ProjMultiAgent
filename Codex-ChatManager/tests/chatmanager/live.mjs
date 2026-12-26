import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture, runtime } from './fixture.mjs';
import { EditorTest, PanelTest, button, commit } from './embedded.mjs';

const location = await fixture();
const agent = await location.Channel.open('VS Code', runtime, process.execPath);
const monitor = await agent.request({ op: 'workspace', path: location.alpha });
const editor = new EditorTest();
const panel = new PanelTest();

async function setup() {

  await editor.open(location);
  await panel.open(location);
  const left = await editor.frame.getByTestId('service').textContent();
  const right = await panel.frame.getByTestId('service').textContent();
  assert.equal(left, right);
  assert.ok(left.includes(monitor.instance.slice(0, 8)));
  console.log('PASS real editor and native panel bridge', left);
}

async function palette(frame) {

  await frame.getByTitle('工具与主题').click();
  const selector = frame.getByLabel('界面主题');
  const list = ['dark', 'light', 'forest', 'contrast', 'ocean', 'host'];

  for (const value of list) {
    await selector.selectOption(value);
    await frame.locator('main[data-palette=' + value + ']').waitFor();
  }

  await button(frame, '取消').click();
  console.log('PASS theme presets');
}

async function snapshot(host, name) {

  if (host.page) {
    await host.page.screenshot({ path: join(location.root, name + '.png') });
  }
}

async function chooseModel(dialog, tool) {

  await button(dialog, tool).click();
  const model = dialog.getByLabel('模型', { exact: true });
  await model.waitFor({ timeout: 65000 });
  const effort = dialog.locator('select[name="effort"]');

  if (await effort.locator('option[value="low"]').count()) {
    await effort.selectOption('low');
  }

  assert.equal(await dialog.locator('select[name="mode"]').inputValue(), 'default');
  const profile = { tool, model: await model.inputValue(), effort: await effort.inputValue(), mode: 'default' };
  assert.ok(profile.model);
  return profile;
}

async function preferences(frame, tool) {

  await frame.getByLabel('选择模型', { exact: true }).click();
  const profile = await chooseModel(frame.getByRole('dialog'), tool);
  await commit(frame, '保存模型');
  await frame.locator('.cm-compose[data-tool="' + tool + '"]').waitFor();
  return profile;
}

async function newBook(frame, name) {

  const tree = frame.locator('.cm-tree');

  if (!await tree.isVisible()) {
    await frame.getByTitle('需求列表', { exact: true }).click();
  }

  await tree.locator('.cm-tree-top .primary').click();
  await frame.getByLabel('需求名称').fill(name);
  await frame.getByLabel('需求说明').fill('独立空项目。只处理本次指定的单个测试文件。');
  await commit(frame, '创建需求');
  await frame.locator('.cm-heading h1').filter({ hasText: '需求讨论' }).waitFor();

  if (await frame.locator('.cm-tree').isVisible()) {
    await frame.getByTitle('收起需求列表').click();
  }
}

async function ask(frame, message, index) {

  const input = frame.getByLabel('会话消息输入');
  await input.fill(message);
  await input.press('Enter');
  const response = frame.locator('.cm-message').filter({ hasText: /· 回复/ }).nth(index);
  const failure = frame.locator('.cm-compose .cm-warning').first();
  await response.or(failure).first().waitFor({ timeout: 360000 });

  if (await failure.isVisible()) {
    throw new Error((await failure.innerText()).slice(0, 240));
  }

  assert.ok((await response.locator('.cm-balloon').innerText()).trim());
}

async function openAside(frame, name) {

  if (!await frame.locator('.cm-side').isVisible()) {
    await button(frame, name).click();
  }
}

async function closeAside(frame) {

  const close = frame.getByTitle('关闭要点');

  if (await close.isVisible()) {
    await close.click();
  }
}

async function prepare(host, tool, key) {

  const { frame } = host;
  const name = '自动验收 · ' + key;
  const file = key + '.txt';
  const text = 'CM-' + key.toUpperCase();
  await newBook(frame, name);
  const profile = await preferences(frame, tool);
  await ask(frame, '讨论一个测试标签。目标是在文件中保存固定的英文标签，请简短复述。', 0);
  await ask(frame, '补充约束，标签不要空格或换行。请简短复述此结论。', 1);
  console.log('PASS discussion', key, profile.model, profile.effort);
  await frame.locator('.cm-message').first().getByTitle('消息操作').click();
  await button(frame.locator('.cm-menu'), '生成计划会话').click();
  await frame.getByLabel('会话名称').fill('标签计划');
  await commit(frame, '创建会话');
  await frame.locator('.cm-heading h1').filter({ hasText: '标签计划' }).waitFor();
  assert.deepEqual(await preferences(frame, tool), profile);
  const target = '创建 ' + file + '，只写入 ' + text + '，不含换行。';
  const message = '请新增一个与 T01 独立的任务，不依赖 T01。任务内容为“' + target
    + '”。文件范围为 ' + file + '，验收为文件内容恰好等于 ' + text + '。按指定格式返回一个任务。';
  await ask(frame, message, 0);
  await openAside(frame, '任务草稿');
  const draft = frame.getByTitle('编辑 T02');
  await draft.waitFor();
  await frame.getByTitle('引用 T02').click();
  await button(frame, '引用到输入区').click();
  const input = frame.getByLabel('会话消息输入');
  assert.match(await input.inputValue(), /^> /);
  await input.fill('');
  await openAside(frame, '任务草稿');
  await draft.click();
  const form = frame.getByRole('dialog');
  await form.getByLabel('任务内容').fill(target);
  await form.getByLabel('验收条件').fill('文件内容仅为 ' + text + '，无换行。');
  await form.getByLabel('预计文件范围').fill(file);
  await form.getByLabel('依赖任务').fill('');
  await commit(frame, '保存任务');
  await closeAside(frame);
  assert.ok(!existsSync(join(location.alpha, file)));
  await snapshot(host, key + '-plan');
  console.log('PASS plan', key, profile.model, profile.effort);
  return { host, tool, name, key, file, text, profile };
}

async function stageExecution(test) {

  const { host, tool, profile } = test;
  const { frame } = host;
  await button(frame, '执行').click();
  const dialog = frame.getByRole('dialog');
  await commit(frame, '取消');
  await button(frame, '执行').click();
  await dialog.locator('input[value="T01"]').uncheck();
  assert.equal(await dialog.locator('input[value="T02"]').isChecked(), true);
  assert.deepEqual(await chooseModel(dialog, tool), profile);
}

async function runTask(test) {

  const { host, key, file, text } = test;
  const { frame } = host;
  await commit(frame, '确认并执行');
  await frame.locator('.cm-heading h1').filter({ hasText: '执行 · 标签计划' }).waitFor();
  await openAside(frame, '执行队列');
  const badge = frame.locator('.cm-queue [data-job]');
  await badge.filter({ hasText: /等待授权|失败|待核对|待确认范围/ }).waitFor({ timeout: 360000 });
  await badge.click();
  const dialog = frame.getByRole('dialog');
  await dialog.waitFor();
  assert.match(await dialog.locator('h2').textContent(), /等待授权/);
  const candidate = dialog.locator('.cm-sides pre').last();
  await candidate.waitFor();
  assert.equal(await candidate.textContent(), text);
  assert.ok(!existsSync(join(location.alpha, file)));
  await snapshot(host, key + '-approval');
  await commit(frame, '允许本次写入');
  await badge.filter({ hasText: '待验收' }).waitFor();
  assert.equal(await readFile(join(location.alpha, file), 'utf8'), text);
  await badge.click();
  await dialog.getByText(/已核对写入内容/).first().waitFor();
  await dialog.getByLabel('验收或重做意见').fill('隔离样例已按字节核对');
  await commit(frame, '验收通过');
  await badge.filter({ hasText: '已验收' }).waitFor();
  await closeAside(frame);
  await button(frame, '会话管理').click();
  const board = frame.locator('.cm-board');
  await board.getByText('已验收', { exact: true }).first().waitFor();
  await button(board, '会话视图').click();
  await board.getByText('已验收', { exact: true }).first().waitFor();
  await snapshot(host, key + '-board');
  console.log('PASS execution', key, 'gate, verify, accept, views');
}

async function inspect(test) {

  const binding = monitor.current.binding;
  const status = await agent.request({ op: 'read', binding });
  let key;

  for (const item of status.current.library.records) {
    if (item.name === test.name) {
      key = item.id;
    }
  }

  assert.ok(key);
  const data = await agent.request({ op: 'focus', binding, requirement: key, session: '' });
  const { book } = data.current.library;
  assert.equal(book.jobs.length, 1);
  assert.equal(book.jobs[0].status, '已验收');
  assert.equal(book.jobs[0].attempts.length, 1);
  const results = [];

  for (const node of book.sessions) {
    assert.equal(node.turns.length, node.stage === '讨论' ? 2 : 1);

    for (const turn of node.turns) {
      assert.equal(turn.status, '完成');
      assert.deepEqual(turn.profile, test.profile);
      assert.ok(turn.native);
      assert.ok(turn.round);
      assert.equal(turn.bDispatched, true);
      assert.ok(turn.sent >= turn.started);
      assert.ok(turn.ended >= turn.sent);
      results.push({
        id: turn.id.slice(0, 8), caller: turn.caller, stage: node.stage, sent: turn.sent,
        ended: turn.ended, tool: turn.profile.tool, model: turn.profile.model, effort: turn.profile.effort,
      });
    }
  }

  console.log('PASS verified', test.key, JSON.stringify(results));
  return results.at(-1);
}

async function pair(first, second, batch) {

  const tests = await Promise.all([
    prepare(editor, first, 'vscode-' + batch), prepare(panel, second, 'desktop-' + batch),
  ]);
  await Promise.all(tests.map(stageExecution));
  await Promise.all(tests.map(runTask));
  const a = await inspect(tests[0]);
  const b = await inspect(tests[1]);
  const overlap = Math.min(a.ended, b.ended) - Math.max(a.sent, b.sent);
  assert.ok(overlap > 0);
  console.log('PASS real parallel files ·', overlap, 'ms');
}

try {
  await setup();
  await palette(editor.frame);
  await palette(panel.frame);

  if (process.argv.includes('--live')) {
    if (process.argv.includes('--only')) {
      const tool = process.argv[process.argv.indexOf('--only') + 1];
      assert.ok(['Codex', 'Antigravity'].includes(tool), '请指定 Codex 或 Antigravity');
      await pair(tool, tool, 'single');
    } else {
      await bothTools();
    }
  }
} catch (error) {
  await snapshot(editor, 'editor-failure');
  await snapshot(panel, 'panel-failure');
  throw error;
} finally {
  agent.close();
  await Promise.all([panel.close(), editor.close()]);
}

async function bothTools() {

  if (!process.argv.includes('--second')) {
    await pair('Codex', 'Antigravity', 1);
  }

  if (!process.argv.includes('--first')) {
    await pair('Antigravity', 'Codex', 2);
  }
}
