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
    await page.getByText(/验收标准/).waitFor();

    await page.getByRole('button', { name: '编辑任务' }).click();
    await page.getByLabel('任务名称').fill(title);
    await page.getByLabel('需求内容').fill(content);
    await page.getByRole('button', { name: '保存更改' }).click();
    await page.getByRole('heading', { name: title }).waitFor();
    assert.equal(await page.locator('.requirement p').textContent(), content);
}

async function verifyHistory(page) {

    await page.getByRole('heading', { name: title }).waitFor();
    await page.getByText(note, { exact: true }).waitFor();
    assert.equal(await page.locator('.requirement p').textContent(), content);
    assert.deepEqual(await page.locator('ol li p').allTextContents(), [note]);
    assert.equal(await page.locator('ol li').count(), 3);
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

    await page.getByLabel('任务笔记').fill(note);
    await Promise.all([
        observer.waitForResponse(receivedNote),
        page.getByRole('button', { name: '添加笔记' }).click()
    ]);

    await verifyHistory(page);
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

async function saveSettings(page) {

    await page.getByRole('button', { name: '工作流设置' }).click();
    await page.getByLabel('方案复审上限').fill('5');
    await page.getByLabel('代码审核上限').fill('8');
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
}

async function verifySettingsConflict(page, url) {

    const observer = await page.context().newPage();
    await openWorkspace(observer, url);
    await observer.getByRole('button', { name: '工作流设置' }).click();
    await observer.getByLabel('方案复审上限').fill('7');
    await observer.getByLabel('代码审核上限').fill('9');

    await saveSettings(page);
    const [response] = await Promise.all([
        observer.waitForResponse(url + 'api/settings'),
        observer.getByRole('button', { name: '保存设置' }).click()
    ]);

    assert.equal(response.status(), 409);
    await observer.getByRole('alert').filter({ hasText: '设置已更新' }).waitFor();
    assert.equal(await observer.getByLabel('方案复审上限').inputValue(), '7');
    assert.equal(await observer.getByLabel('代码审核上限').inputValue(), '9');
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
    assert.equal(await page.getByLabel('代码审核上限').inputValue(), '8');
    assert.deepEqual(await page.evaluate(horizontalOverflow), []);

    await page.getByRole('button', { name: '关闭设置' }).click();
    await page.getByRole('button', { name: '编辑任务' }).click();
    await page.getByLabel('需求内容').waitFor();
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
}

async function runServer(context, saved, scenario) {

    const child = spawn(process.execPath, [main, '--tray'], {
        env: { ...process.env, AGENT_WORKBENCH_SAVED: saved, PORT: '0' },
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
        await context.close();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

await run();
console.log('工作台浏览器验收通过，已验证草稿、跨页同步、搜索、草稿与设置冲突、窄屏布局及服务重启恢复。');
