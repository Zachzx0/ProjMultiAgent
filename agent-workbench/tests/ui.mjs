import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

const main = resolve(import.meta.dirname, '../dist/server/main.js');
const title = '订单状态筛选';
const content = '增加已完成选项。\n  保留已有排序。';
const note = '确认空列表提示。';

function findBrowser() {

    const paths = [
        process.env.WORKBENCH_BROWSER,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        chromium.executablePath()
    ];

    const executable = paths.filter(Boolean).find(existsSync);
    assert.ok(executable, '请通过 WORKBENCH_BROWSER 指定 Chrome 或 Edge 可执行文件。');

    return executable;
}

function collectChange(sequences, message) {

    if (message.eventName === 'change') {
        sequences.push(JSON.parse(message.data).sequence);
    }
}

function horizontalOverflow() {

    const overflow = [];

    for (const element of document.querySelectorAll('html, body, main, .page, .sheet, dialog')) {
        if (element.scrollWidth > element.clientWidth) {
            overflow.push([element.tagName, element.className, element.scrollWidth, element.clientWidth]);
        }
    }

    return overflow;
}

async function openWorkspace(page, url) {

    await page.goto(url);
    await page.getByText('本地服务在线').waitFor();
}

async function saveDraft(page) {

    await page.getByText('暂无任务会话').waitFor();
    await page.getByLabel('任务名称').fill('订单筛选');
    await page.getByLabel('插入模板').selectOption('feature');
    assert.match(await page.getByLabel('需求内容').inputValue(), /验收标准/);

    await page.getByRole('button', { name: '保存草稿' }).click();
    await page.getByRole('heading', { name: '订单筛选' }).waitFor();
    await page.locator('.requirement').getByText(/验收标准/).waitFor();

    await page.getByRole('button', { name: '编辑任务' }).click();
    await page.getByLabel('任务名称').fill(title);
    await page.getByLabel('需求内容').fill(content);
    await page.getByRole('button', { name: '保存更改' }).click();
    await page.getByRole('heading', { name: title }).waitFor();
    assert.equal(await page.locator('.requirement p').textContent(), content);
}

async function verifyHistory(page) {

    await page.getByRole('heading', { name: title }).waitFor();
    await page.locator('.messages').getByText(note, { exact: true }).waitFor();
    assert.equal(await page.locator('.requirement p').textContent(), content);
    const history = page.getByRole('log', { name: '会话记录' });
    const texts = await history.locator('.msg-user p').allTextContents();
    assert.equal(texts.length, 3);
    assert.match(texts[0], /验收标准/);
    assert.deepEqual(texts.slice(1), [content, note]);
    assert.equal(await history.locator('.msg-agent, .msg-dispatch').count(), 0);
}

async function receivedNote(response) {

    let bUpdated = false;

    if (new URL(response.url()).pathname.startsWith('/api/tasks/')) {
        const task = await response.json();
        bUpdated = task.sequence === 3;
    }

    return bUpdated;
}

function recordWrites(writes, request) {

    if (request.method() === 'PUT') {
        writes.push(request.url());
    }
}

async function discardChanges(dialog) {

    await dialog.accept();
}

async function verifyStaleDraft(observer, unsaved) {

    const writes = [];
    observer.on('request', recordWrites.bind(null, writes));
    await observer.getByRole('button', { name: '保存更改' }).click();
    await observer.getByRole('alert').filter({ hasText: '任务已在其他页面更新' }).waitFor();
    assert.equal(await observer.getByLabel('需求内容').inputValue(), unsaved);
    assert.deepEqual(writes, []);

    observer.once('dialog', discardChanges);
    await observer.getByRole('button', { name: '取消' }).click();
    await verifyHistory(observer);
}

async function syncNote(page, url) {

    const observer = await page.context().newPage();
    const session = await page.context().newCDPSession(observer);
    const sequences = [];
    session.on('Network.eventSourceMessageReceived', collectChange.bind(null, sequences));
    await session.send('Network.enable');

    await openWorkspace(observer, url);
    await observer.getByRole('heading', { name: title }).waitFor();
    await observer.getByRole('button', { name: '编辑任务' }).click();
    const unsaved = '本页尚未保存的修改';
    await observer.getByLabel('需求内容').fill(unsaved);

    await page.getByLabel('会话消息').fill(note);
    await Promise.all([
        observer.waitForResponse(receivedNote),
        page.getByRole('button', { name: '保存备注', exact: true }).click()
    ]);

    await verifyHistory(page);
    await page.locator('.session[aria-current=true] small').filter({ hasText: note }).waitFor();
    await verifyStaleDraft(observer, unsaved);

    await observer.close();
    assert.deepEqual(sequences, [3]);
}

async function searchTasks(page) {

    await page.getByRole('button', { name: '新建任务' }).click();
    await page.getByLabel('任务名称').waitFor();
    const search = page.getByLabel('搜索任务');
    await search.fill('不匹配的关键词');
    await page.getByText('没有匹配的任务').waitFor();
    assert.equal(await page.getByRole('navigation').getByRole('button').count(), 0);

    await search.fill('状态');
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await verifyHistory(page);
}

async function verifyReminderPolicy(page) {

    const dialog = page.getByRole('dialog', { name: '工作流设置' });
    await dialog.getByText('模型无有效输出提醒').waitFor();
    assert.equal(await dialog.getByRole('spinbutton').count(), 3);
    assert.equal(await dialog.getByRole('checkbox', { name: /持续模式/ }).count(), 3);
    assert.equal(await dialog.locator('input[name^="timeout-"]').count(), 0);

    const policy = await dialog.locator('.reminder-policy').innerText();
    assert.match(policy, /10 分钟、30 分钟、1 小时、2 小时/);
    assert.match(policy, /非空白标准输出.*重新计时/);
    assert.match(policy, /不会.*自动中断.*手动中断/);
}

async function verifyReviewBounds(page) {

    for (const label of ['方案复审上限', '成果复审上限', '代码复审上限']) {
        const limit = page.getByLabel(label);
        const initial = await limit.inputValue();

        for (const invalid of ['0', '21', '1.5', '']) {
            await limit.fill(invalid);
            assert.equal(await page.locator('dialog input:invalid').count(), 1);
        }

        for (const valid of ['1', '20', initial]) {
            await limit.fill(valid);
            assert.equal(await page.locator('dialog input:invalid').count(), 0);
        }
    }
}

async function saveSettings(page) {

    await page.getByRole('button', { name: '工作流设置' }).click();
    await page.getByLabel('方案复审上限').fill('5');
    await page.getByLabel('代码复审上限').fill('8');
    await page.getByLabel('成果复审上限').fill('6');
    const continuous = page.getByRole('checkbox', { name: '成果复审 · 持续模式' });
    await continuous.check();
    assert.equal(await page.getByLabel('成果复审上限').isDisabled(), true);
    assert.equal(await page.getByLabel('代码复审上限').isDisabled(), false);

    await verifyReminderPolicy(page);
    assert.equal(await page.locator('dialog input:invalid').count(), 0);
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
}

async function verifySettingsConflict(page, url) {

    const observer = await page.context().newPage();
    await openWorkspace(observer, url);
    await observer.getByRole('button', { name: '工作流设置' }).click();
    await observer.getByLabel('方案复审上限').fill('7');
    await observer.getByLabel('代码复审上限').fill('9');
    await verifyReviewBounds(observer);

    await saveSettings(page);
    const [response] = await Promise.all([
        observer.waitForResponse(url + 'api/settings'),
        observer.getByRole('button', { name: '保存设置' }).click()
    ]);

    assert.equal(response.status(), 409);
    await observer.getByRole('alert').filter({ hasText: '设置已更新' }).waitFor();
    assert.equal(await observer.getByLabel('方案复审上限').inputValue(), '7');
    assert.equal(await observer.getByLabel('代码复审上限').inputValue(), '9');
    await verifyReminderPolicy(observer);
    await observer.close();
}

async function verifyReopened(context, url) {

    const page = await context.newPage();
    await page.setViewportSize({ width: 375, height: 812 });
    await openWorkspace(page, url);
    await verifyHistory(page);
    assert.deepEqual(await page.evaluate(horizontalOverflow), []);

    await page.getByRole('button', { name: '切换侧栏' }).click();
    await page.getByRole('button', { name: '工作流设置' }).click();
    assert.equal(await page.getByLabel('方案复审上限').inputValue(), '5');
    assert.equal(await page.getByLabel('代码复审上限').inputValue(), '8');
    const continuous = page.getByRole('checkbox', { name: '成果复审 · 持续模式' });
    assert.equal(await continuous.isChecked(), true);
    await continuous.uncheck();
    assert.equal(await page.getByLabel('成果复审上限').inputValue(), '6');
    assert.equal(await page.getByLabel('成果复审上限').isEnabled(), true);

    await verifyReminderPolicy(page);
    assert.deepEqual(await page.evaluate(horizontalOverflow), []);

    await page.getByRole('button', { name: '关闭设置' }).click();
    await page.getByRole('button', { name: '编辑任务' }).click();
    await page.getByLabel('需求内容').waitFor();
    assert.deepEqual(await page.evaluate(horizontalOverflow), []);
    await page.close();
}

async function verifyEditRecovery(context, url) {

    const unsaved = '已自动保存的本地编辑内容';
    const editor = await context.newPage();
    await openWorkspace(editor, url);
    await editor.getByRole('button', { name: '编辑任务' }).click();
    await editor.getByLabel('需求内容').fill(unsaved);
    await editor.getByText('已自动保存本地副本', { exact: true }).waitFor();
    await editor.close();

    const reopened = await context.newPage();
    await openWorkspace(reopened, url);
    await verifyHistory(reopened);
    await reopened.getByRole('button', { name: '编辑任务' }).click();
    await reopened.getByText('已恢复本地副本', { exact: true }).waitFor();
    assert.equal(await reopened.getByLabel('需求内容').inputValue(), unsaved);
    reopened.once('dialog', discardChanges);
    await reopened.getByRole('button', { name: '取消' }).click();
    await reopened.getByRole('button', { name: '编辑任务' }).click();
    assert.equal(await reopened.getByLabel('需求内容').inputValue(), content);
    await reopened.close();
}

async function withholdReceipt(gate, route) {

    // 服务已落盘，但关页前不会收到 PUT 回执。
    await route.fetch();
    await gate.promise;
    await route.abort();
}

async function verifyPendingInput(context, url) {

    const editor = await context.newPage();
    const gate = Promise.withResolvers();
    const lastText = '尾部修改'.repeat(7000);
    await editor.route('**/api/drafts/*', withholdReceipt.bind(null, gate));
    await openWorkspace(editor, url);
    await editor.getByRole('button', { name: '新建任务' }).click();
    await editor.getByLabel('任务名称').fill('关页恢复测试');
    await editor.getByLabel('需求内容').fill('首批输入');
    await editor.getByRole('navigation').getByText('关页恢复测试').waitFor();
    await editor.getByLabel('需求内容').fill(lastText);
    editor.once('dialog', discardChanges);
    await editor.goto('about:blank');
    gate.resolve();
    await editor.close();

    const reopened = await context.newPage();
    await openWorkspace(reopened, url);
    assert.equal(await reopened.getByLabel('需求内容').inputValue(), lastText);
    await reopened.getByText('已自动保存', { exact: true }).waitFor();
    const response = await reopened.request.get(url + 'api/tasks');
    const tasks = await response.json();
    assert.equal(tasks.length, 2);
    assert.equal(tasks[0].sequence, 2);
    assert.equal(tasks[0].status, 'draft');
    await reopened.close();
}

async function switchConversations(context, url) {

    const page = await context.newPage();
    await openWorkspace(page, url);
    await page.getByLabel('需求内容').waitFor();
    const second = '批量导出订单';
    await page.getByRole('button', { name: '新建任务' }).click();
    await page.getByLabel('任务名称').fill(second);
    await page.getByLabel('需求内容').fill('表头保留' + '长文本'.repeat(500));
    await page.getByRole('button', { name: '保存草稿' }).click();
    const messages = page.getByRole('log', { name: '会话记录' });
    await messages.locator('.requirement').waitFor();
    const input = page.getByLabel('会话消息');
    await input.fill('第一行');
    await input.press('Shift+Enter');
    await input.pressSequentially('CSV');
    assert.equal(await input.inputValue(), '第一行\nCSV');
    await input.press('Enter');
    await messages.getByText('第一行 CSV', { exact: true }).waitFor();
    assert.equal(await messages.locator('p').last().textContent(), '第一行\nCSV');

    const list = page.getByRole('navigation', { name: '任务会话' });
    await list.getByRole('button', { name: new RegExp(title) }).click();
    await verifyHistory(page);
    await list.getByRole('button', { name: new RegExp(second) }).click();
    await messages.getByText('第一行 CSV', { exact: true }).waitFor();
    assert.equal(await messages.locator('.msg-user').count(), 2);
    assert.deepEqual(await page.evaluate(horizontalOverflow), []);
    await page.close();
}

async function exerciseWorkspace(context, url) {

    const page = await context.newPage();
    await openWorkspace(page, url);
    await saveDraft(page);
    await syncNote(page, url);
    await searchTasks(page);
    await verifySettingsConflict(page, url);
    await page.close();

    await verifyReopened(context, url);
    await verifyEditRecovery(context, url);
}

async function runServer(context, saved, scenario) {

    const child = spawn(process.execPath, [main, '--tray'], {
        env: { ...process.env, LOCALAPPDATA: saved, AGENT_WORKBENCH_SAVED: saved, PORT: '0' },
        stdio: ['pipe', 'pipe', 'inherit'],
        timeout: 60000,
        windowsHide: true
    });
    const closed = once(child, 'close');

    try {
        const lines = createInterface({ input: child.stdout });
        const first = await lines[Symbol.asyncIterator]().next();
        assert.ok(!first.done);
        assert.match(first.value, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        await scenario(context, first.value);
    } finally {
        if (child.exitCode === null) {
            child.stdin.end('stop\n');
        }

        assert.equal((await closed)[0], 0);
    }
}

function collectError(errors, event) {

    errors.push(event.error().message);
}

async function run() {

    using saved = mkdtempDisposableSync(join(tmpdir(), 'workbench-ui-'));
    const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });

    try {
        const context = await browser.newContext();
        context.setDefaultTimeout(8000);
        const errors = [];
        context.on('weberror', collectError.bind(null, errors));

        await runServer(context, saved.path, exerciseWorkspace);
        await runServer(context, saved.path, verifyReopened);
        await runServer(context, saved.path, verifyPendingInput);
        await runServer(context, saved.path, switchConversations);
        await context.close();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

await run();
console.log('工作台浏览器验收通过，已验证草稿、跨页同步、搜索、草稿与设置冲突、窄屏布局及服务重启恢复。');
