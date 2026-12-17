import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

const command = '@主Agent 取消CodeBuddy Code · 混元 · Hunyuan / hy4flash-free模型的参与重新开一个astra6.3';
const primary = 'gpt-6.3-astra';
const reviewer = 'hy4flash-free';
const main = resolve(import.meta.dirname, '../dist/server/main.js');
const fixture = String.raw`
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const model = args[args.indexOf('--model') + 1];

function respond(packet) {

    const { proof, stage, question } = packet;
    let sessionId = 'author';
    let text = '';

    if (question === '为什么是这个结果？') {
        assert.equal(packet.member, 0);
        assert.equal(args.includes('--resume'), false);
        sessionId = 'lead-' + packet.status;
        text = '主办已答疑 ' + packet.status;
    } else if (question) {
        assert.equal(packet.member, 1);
        assert.equal(question, '进度如何？');
        assert.equal(args.includes('--resume'), false);
        sessionId = 'chat';
        text = '方案已收到，等待继续复审。';
    } else if (stage === 'plan') {
        text = JSON.stringify({ proof, plan: '方案已准备。' });
    } else if (stage === 'code') {
        // 无项目任务跨作业通过方案材料恢复，主办使用新会话。
        assert.equal(args.includes('--resume'), false);
        assert.equal(packet.plan, '方案已准备。');
        assert.deepEqual(packet.memberInstructions, []);
        sessionId = 'author-code';
        text = JSON.stringify({ proof, result: '已按方案完成。' });
    } else {
        assert.equal(args.includes('--resume'), false);

        if (model === 'gpt-6.3-astra') {
            assert.deepEqual(packet.memberInstructions, ['核对风险。']);
        }

        sessionId = 'review-' + stage;
        text = JSON.stringify({ proof, verdict: 'accept', reason: '复审完成。' });
    }

    // 让首次复审报告不匹配的模型，形成可重复的暂停点。
    const actual = model === 'hy4flash-free' ? 'wrong' : model;
    console.log(JSON.stringify({ model: actual, sessionId, text }));
}

if (args[0] === '--version') {
    console.log('fixture 1.0');
} else if (args[0] === '--help') {
    console.log('usage: run --model --resume');
} else {
    const prompt = readFileSync(0, 'utf8').trim();

    if (prompt.startsWith('Output exactly')) {
        console.log(JSON.stringify({ model, sessionId: 'check', text: prompt.split(' ').at(-1) }));
    } else {
        respond(JSON.parse(prompt.split('\n').at(-1)));
    }
}
`;

function browserPath() {

    const options = [
        process.env.WORKBENCH_BROWSER,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        chromium.executablePath()
    ];
    const path = options.filter(Boolean).find(existsSync);
    assert.ok(path, '请通过 WORKBENCH_BROWSER 指定 Chrome 或 Edge。');

    return path;
}

function isolate(root) {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.cjs'), fixture);
    const executable = join(root, 'stub.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\index.cjs" %*');

    const saved = join(root, 'Saved');
    const core = join(saved, 'Core');
    mkdirSync(core, { recursive: true });
    const config = {
        id: randomUUID(), revision: 1, name: '混元', template: 'custom', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], format: 'json',
        runArgs: ['run', '--model', '{model}'], resumeArgs: ['run', '--model', '{model}', '--resume', '{session}'],
        models: [
            { provider: 'local', model: primary, agentName: '起草员' },
            { provider: 'Hunyuan', model: reviewer, agentName: 'CodeBuddy Code' }
        ]
    };
    const check = { bReady: false, version: '', message: '尚未检查', checkedAt: '' };
    const registry = { schema: 1, entries: [{ config, check, verifications: [] }] };
    writeFileSync(join(core, 'cli-configs.json'), JSON.stringify(registry));

    return {
        PATH: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, ProgramFiles: root,
        TEMP: root, TMP: root, HOME: root, CODEX_HOME: root, SystemRoot: process.env.SystemRoot,
        AGENT_WORKBENCH_SAVED: saved, PORT: '0'
    };
}

function button(container, name) {

    return container.getByRole('button', { name, exact: true });
}

async function snapshot(page) {

    const url = new URL('/api/tasks', page.url()).href;
    const tasks = await (await page.request.get(url)).json();
    assert.equal(tasks.length, 1);
    const response = await page.request.get(url + '/' + tasks[0].id);
    assert.equal(response.status(), 200);

    return response.json();
}

function checkStripBounds(strip) {

    strip.scrollLeft = strip.scrollWidth;

    return {
        bScrolled: strip.scrollLeft > 0,
        bFits: document.documentElement.scrollWidth <= window.innerWidth,
        bLastVisible: strip.lastElementChild.getBoundingClientRect().right <= window.innerWidth
    };
}

async function verifyMemberStrip(page) {

    const strip = page.getByRole('list', { name: '成员状态' });
    const expected = ['空闲', '异常'];
    assert.deepEqual(await strip.locator('.member-badge').allInnerTexts(), expected);
    await page.locator('.bindings summary').click();
    assert.deepEqual(await page.locator('.bindings .member-badge').allInnerTexts(), expected);
    await page.locator('.bindings summary').click();

    const original = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 760 });
    assert.deepEqual(await strip.evaluate(checkStripBounds), { bScrolled: true, bFits: true, bLastVisible: true });
    await page.setViewportSize(original);
}

async function chooseRoles(page) {

    const first = page.getByRole('checkbox', { name: /gpt-6\.3-astra/ });
    const second = page.getByRole('checkbox', { name: /hy4flash-free/ });
    const role = page.getByRole('combobox', { name: '角色' });
    await first.check();
    await second.check();
    assert.equal(await role.inputValue(), 'reviewer');
    await role.selectOption('executor');
    await button(page, '提交并执行').click();
    const dialog = page.getByRole('dialog', { name: '确认执行范围' });
    await dialog.getByText('执行1', { exact: true }).waitFor();
    await dialog.getByText(/独立会话自审/).waitFor();
    await button(dialog, '取消').click();

    await first.uncheck();
    assert.equal(await role.count(), 0);
    await page.getByRole('group', { name: /hy4flash-free/ }).getByText('主 Agent').waitFor();
    await second.uncheck();
    await first.check();
    await second.check();
    assert.equal(await role.inputValue(), 'reviewer');
}

async function blockCatalog(calls, route) {

    calls.push(route.request().url());
    await route.abort();
}

async function switchRole(page, before, bExecutor) {

    await button(page, '角色/模型管理').click();
    const dialog = page.getByRole('dialog', { name: '角色/模型管理' });
    const confirm = button(dialog, '确认修改角色');
    const target = dialog.getByLabel('目标成员');
    assert.equal(await button(dialog, '修改角色').getAttribute('aria-pressed'), 'true');
    assert.equal(await confirm.isDisabled(), true);
    assert.equal(await target.locator('option[value="0"]').isDisabled(), true);
    assert.equal(await dialog.getByLabel('替换模型').count(), 0);

    if (before.status === 'ready') {
        assert.equal(await button(dialog, '替换模型').count(), 0);
        assert.equal(await button(dialog, '移除成员').count(), 0);
    } else {
        await button(dialog, '移除成员').click();
        await target.selectOption('0');
        await button(dialog, '修改角色').click();
        assert.equal(await target.inputValue(), '-1');
    }

    await target.selectOption('1');
    const change = bExecutor ? '当前为复审 → 改为执行' : '当前为执行 → 改为复审';
    await dialog.getByText(change).waitFor();
    assert.equal((await snapshot(page)).sequence, before.sequence);

    const request = page.waitForRequest('**/api/tasks/' + before.id + '/agents');
    await confirm.click();
    assert.deepEqual((await request).postDataJSON(), {
        expectedSequence: before.sequence, action: 'role', member: 1, bExecutor, confirmed: true
    });
    await dialog.waitFor({ state: 'hidden' });

    const role = bExecutor ? '@执行1' : '@复审1';
    await page.locator('.member-strip').getByText(role).waitFor();
    const after = await snapshot(page);
    assert.equal(after.status, before.status);
    assert.deepEqual(after.bindings[0], before.bindings[0]);
    assert.equal(Boolean(after.bindings[1].bExecutor), bExecutor);
    assert.deepEqual(after.bindings[1].verification, before.bindings[1].verification);
    assert.equal(after.bindings[1].agentId, before.bindings[1].agentId);

    return after;
}

async function verifyRoleChanges(page, before) {

    const input = page.getByLabel('会话消息');
    const draft = '尚未发送的消息。';
    const calls = [];
    const block = blockCatalog.bind(null, calls);
    await page.route('**/api/cli', block);
    await input.fill(draft);
    const assigned = await switchRole(page, before, true);
    assert.equal(await input.inputValue(), draft);
    const restored = await switchRole(page, assigned, false);
    assert.equal(await input.inputValue(), draft);
    await input.fill('');
    await page.unroute('**/api/cli', block);
    assert.deepEqual(calls, []);

    return restored;
}

async function start(page) {

    await button(page, '切换侧栏').click();
    await page.getByLabel('任务名称').fill('成员替换验收');
    await page.getByLabel('需求内容').fill('交付方案。');
    await page.getByText(/关联 CLI 模型/).click();
    await chooseRoles(page);
    await button(page, '保存草稿').click();
    await button(page, '开始执行').waitFor();
    const ready = await snapshot(page);
    assert.equal(ready.status, 'ready');
    await verifyRoleChanges(page, ready);
    await button(page, '开始执行').click();
    const dialog = page.getByRole('dialog', { name: '确认执行范围' });
    await button(dialog, '确认执行').click();
    await button(page, '继续执行').waitFor();
    const task = await snapshot(page);
    assert.equal(task.status, 'execution_failed');
    assert.equal(task.execution.stage, 'plan_review');
    assert.equal(task.bindings[0].verification.model, primary);
    assert.equal(task.bindings[1].verification.model, reviewer);
    await verifyMemberStrip(page);

    return task;
}

async function replaceReviewer(page, before) {

    const input = page.getByLabel('会话消息');
    await input.fill(command);
    await input.press('Enter');
    const dialog = page.getByRole('dialog', { name: '角色/模型管理' });
    await dialog.locator('strong').filter({ hasText: /hy4flash-free.*→.*gpt-6\.3-astra/ }).waitFor();
    assert.equal(await dialog.getByLabel('目标成员').inputValue(), '1');
    assert.equal((await snapshot(page)).sequence, before.sequence);
    await button(dialog, '确认替换').click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.messages .msg-user').filter({ hasText: command }).waitFor();
    const task = await snapshot(page);
    assert.equal(task.status, 'execution_interrupted');
    assert.equal(task.execution.authorSession, 'author');
    assert.equal(task.execution.stage, 'plan_review');
    assert.deepEqual(task.bindings[0], before.bindings[0]);
    assert.equal(task.bindings[1].verification.model, primary);
    assert.ok(task.bindings[1].agentId);
    assert.notEqual(task.bindings[1].agentId, task.bindings[0].agentId);
    assert.deepEqual(await page.locator('.member-strip .member-badge').allInnerTexts(), ['空闲', '空闲']);

    return task;
}

async function chat(page, before) {

    const input = page.getByLabel('会话消息');
    await button(page, '@ 成员').click();
    await page.getByRole('button', { name: /@复审1.*gpt-6\.3-astra/ }).click();
    assert.equal(await input.inputValue(), '@复审1 ');
    await input.fill('@复审1 进度如何？');
    await button(page, '发送').click();
    const dialog = page.getByRole('dialog', { name: '独立对话' });
    assert.equal(await dialog.getByLabel('目标成员').inputValue(), '1');
    await button(dialog, '确认发送').click();
    const reply = page.locator('.messages .msg-agent').filter({ hasText: '方案已收到，等待继续复审。' });
    await reply.waitFor();
    const task = await snapshot(page);
    assert.equal(task.status, before.status);
    assert.deepEqual(task.execution, before.execution);
    const event = task.events.at(-1);
    const message = event.messages.at(-1);
    const replyTime = message.createdAt ?? event.createdAt;
    assert.equal(await reply.locator('time').getAttribute('datetime'), replyTime);
    assert.equal(message.agentId, before.bindings[1].agentId);
    assert.equal(message.sessionId, 'chat');

    await button(page, '下达指令').click();
    await input.fill('@复审1 核对风险。');
    await input.press('Enter');
    const instruction = page.getByRole('dialog', { name: '下达指令' });
    assert.equal(await instruction.getByLabel('目标成员').inputValue(), '1');
    await button(instruction, '确认下达').click();
    await instruction.waitFor({ state: 'hidden' });
    const changed = await snapshot(page);
    assert.equal(changed.status, 'execution_interrupted');
    assert.deepEqual(changed.execution.memberInstructions, { [message.agentId]: ['核对风险。'] });

    await page.reload();
    await reply.waitFor();
    assert.equal(await reply.locator('time').getAttribute('datetime'), replyTime);
    await button(page, '继续执行').click();
    await page.locator('.execution h2').filter({ hasText: /^完成/ }).waitFor();
    assert.equal((await snapshot(page)).status, 'completed');
}

async function rejectLead(route) {

    await route.fulfill({ status: 409, json: { message: '任务刚刚更新，请重试。' } });
}

async function askLead(page, bUseEnter) {

    const input = page.getByLabel('会话消息');
    const question = '为什么是这个结果？';
    const before = await snapshot(page);
    const path = '**/api/tasks/' + before.id + '/agents';
    await input.fill(question);

    if (bUseEnter) {
        await page.route(path, rejectLead, { times: 1 });
        await input.press('Enter');
        await page.getByRole('alert').filter({ hasText: '任务刚刚更新，请重试。' }).waitFor();
        assert.equal(await input.inputValue(), question);
    }

    const request = page.waitForRequest(path);

    if (bUseEnter) {
        await input.press('Enter');
    } else {
        await button(page, '发送').click();
    }

    assert.deepEqual((await request).postDataJSON(), {
        expectedSequence: before.sequence, action: 'lead', member: 0, confirmed: true, text: question
    });
    await page.locator('.messages .msg-user').filter({ hasText: question }).first().waitFor();
    await page.locator('.messages .msg-agent').filter({ hasText: '主办已答疑 ' + before.status }).waitFor();
    assert.equal(await input.inputValue(), '');
    const after = await snapshot(page);
    assert.equal(after.status, before.status);
    assert.deepEqual(after.execution, before.execution);

    return after;
}

async function run() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb agents ui '));
    const env = isolate(root.path);
    const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
    const child = spawn(process.execPath, [main, '--tray'], {
        env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, timeout: 60000
    });
    const closed = once(child, 'close');

    try {
        const lines = createInterface({ input: child.stdout });
        const first = await lines[Symbol.asyncIterator]().next();
        assert.match(first.value, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        const page = await browser.newPage();
        page.setDefaultTimeout(12000);
        const errors = [];
        page.on('pageerror', errors.push.bind(errors));

        try {
            await page.goto(first.value);
            await start(page);
            const task = await askLead(page, true);
            const updated = await replaceReviewer(page, task);
            const restored = await verifyRoleChanges(page, updated);
            await chat(page, restored);
            await askLead(page, false);
            await page.getByLabel('会话消息').fill('仅留存到本地。');
            await button(page, '本地备注').click();
            await page.locator('.messages .msg-user').filter({ hasText: '仅留存到本地。' }).waitFor();
            assert.equal((await snapshot(page)).events.at(-1).kind, 'note');
            assert.deepEqual(errors, []);
        } catch (error) {
            console.error(await page.locator('body').innerText(), errors);
            throw error;
        }
    } finally {
        await browser.close();

        if (child.exitCode === null) {
            child.stdin.end('stop\n');
        }

        assert.equal((await closed)[0], 0);
    }
}

await run();
console.log('成员界面验收通过，已覆盖成员分工、启动前和暂停时修改角色、主 Agent 答疑、发送失败重试、本地备注、成员替换、定向对话、刷新恢复和继续执行。');
