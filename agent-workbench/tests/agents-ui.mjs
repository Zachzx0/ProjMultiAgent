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

    if (question) {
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

async function start(page) {

    await button(page, '切换侧栏').click();
    await page.getByLabel('任务名称').fill('成员替换验收');
    await page.getByLabel('需求内容').fill('交付方案。');
    await page.getByText(/关联 CLI 模型/).click();
    await page.getByRole('checkbox', { name: /gpt-6\.3-astra/ }).check();
    await page.getByRole('checkbox', { name: /hy4flash-free/ }).check();
    await button(page, '提交并执行').click();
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
            const task = await start(page);
            const updated = await replaceReviewer(page, task);
            await chat(page, updated);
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
console.log('成员界面验收通过，已覆盖命令确认、同模型独立替换、定向对话、刷新恢复和继续执行。');
