import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { fixture } from './fixture.mjs';
import { EditorTest, PanelTest, button } from './embedded.mjs';
import { openRig, task } from './rig.mjs';

async function pendingReview(location) {

  const rig = await openRig(location);

  try {
    await rig.configure();
    const parent = rig.create();
    const plan = rig.plan(parent, [task('确认演示文件', 'review.txt')]);
    rig.confirm(plan, 'T01');
    await rig.provider.calls[0].propose('review.txt', '双端验收用例');
    rig.control('T01', 'apply');
    rig.state('T01', '待验收');
  } finally {
    await rig.dispose();
  }
}

async function openBoard(frame) {

  if (!await frame.locator('.cm-tree').isVisible()) {
    await frame.getByTitle('需求列表', { exact: true }).click();
  }

  await frame.locator('.cm-book-main').filter({ hasText: '阶段验收' }).click();
  await frame.locator('.cm-board .cm-job').filter({ hasText: '待验收' }).first().waitFor();
}

async function acceptInEditor(frame) {

  await frame.locator('.cm-board .cm-job').filter({ hasText: '待验收' }).first().click();
  const dialog = frame.getByRole('dialog');
  await dialog.getByText(/后台重启/u).waitFor();
  assert.ok(await button(dialog, '验收通过').isDisabled());
  await dialog.getByRole('button', { name: /负责会话/u }).click();
  await frame.locator('.cm-heading h1').filter({ hasText: '执行' }).waitFor();

  if (!await frame.locator('.cm-side').isVisible()) {
    await button(frame, '执行队列').click();
  }

  await button(frame, '继续执行').click();
  await button(frame, '暂停队列').waitFor();
  await frame.locator('.cm-queue .cm-job').first().click();
  await dialog.getByText('双端验收用例', { exact: true }).waitFor();
  await button(dialog, '验收通过').click();
  await frame.locator('.cm-queue .cm-job').filter({ hasText: '已验收' }).first().waitFor();
}

async function verifySync() {

  const location = await fixture();
  await pendingReview(location);
  const editor = new EditorTest();
  const panel = new PanelTest();

  try {
    await editor.open(location);
    await panel.open(location, true);
    await openBoard(editor.frame);
    await openBoard(panel.frame);
    const row = editor.page.locator('.monaco-list-row').filter({ hasText: '阶段验收' });
    await row.filter({ hasText: '待验收' }).waitFor();
    await acceptInEditor(editor.frame);
    const start = Date.now();
    await row.filter({ hasText: '已结束' }).waitFor({ timeout: 8000 });
    console.log('PASS · VS Code sidebar caught up after', Date.now() - start, 'ms');
    await panel.frame.locator('.cm-board .cm-job').filter({ hasText: '已验收' }).first().waitFor();
    await button(editor.frame, '会话管理').click();
    await editor.frame.locator('.cm-board .cm-job').filter({ hasText: '已验收' }).first().waitFor();
    await editor.page.screenshot({ path: join(location.root, 'review-sync.png') });
    console.log('PASS · both boards show the accepted task after restart and manual resume');
  } catch (error) {
    if (editor.page) {
      await editor.page.screenshot({ path: join(location.root, 'review-error.png') });
    }

    throw error;
  } finally {
    await panel.close();
    await editor.close();
  }
}

await verifySync();
