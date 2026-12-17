import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

const main = resolve(import.meta.dirname, '../dist/server/main.js');
const shim = '"%_prog%" "%dp0%\\node_modules\\fixture\\index.cjs" %*';
const fixture = String.raw`
const assert = require('node:assert/strict');
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);

function finishPlan(gate, tail) {

    if (existsSync(gate)) {
        clearInterval(timer);
        console.log(tail);
    }
}

let timer;

if (args[0] === '--version') {
    console.log('fixture 1.0');
} else if (args[0] === '--help') {
    console.log('usage: run --model --resume');
} else {
    const prompt = readFileSync(0, 'utf8').trim();
    const token = /[0-9a-f-]{36}$/.exec(prompt);
    const model = args[args.indexOf('--model') + 1];
    let stage = 'verify';
    let sessionId = 'check-' + model;
    let text = '';
    let gate = '';

    if (token) {
        assert.equal(args.includes('-c'), false);
        text = token[0];
    } else if (prompt.includes('"question":"当前进度如何？"')) {
        const packet = JSON.parse(prompt.split('\n').at(-1));
        assert.equal(packet.member, 0);
        assert.equal(packet.status, 'running');
        stage = 'lead';
        sessionId = 'running-lead';
        text = '当前处于制定方案阶段。';
    } else {
        const packet = JSON.parse(prompt.split('\n').at(-1));
        stage = packet.stage;
        const bManual = process.env.MANUAL === '1';
        let after = '42\n';

        if (bManual) {
            const tier = model === 'alpha' ? 'fast' : 'default';
            const effort = model === 'alpha' ? 'ultra' : 'medium';
            assert.ok(args.includes('service_tier="' + tier + '"'));
            assert.ok(args.includes('model_reasoning_effort="' + effort + '"'));
        }

        if (packet.round === 2) {
            assert.ok(bManual);
            assert.equal(packet.feedback, '请给答案添加前缀。');
            after = '答案：42\n';
        } else {
            assert.equal(packet.round, 1);
        }

        assert.equal(packet.requirement, process.env.FILE_TASK || '创建 answer.txt 并写入 42。');
        assert.equal(existsSync(join(packet.project, 'answer.txt')), false);
        const reply = { proof: packet.proof };
        sessionId = 'author-session';

        if (process.env.REPLAN) {
            if (packet.instructions.length === 0) {
                assert.equal(stage, 'plan');
            } else {
                assert.deepEqual(packet.instructions, ['改写为 43。']);
                after = '43\n';
            }
        }

        if (stage === 'plan') {
            reply.plan = process.env.FILE_TASK || '新增一个文本文件，核对内容为 42。';

            if (process.env.REPLAN) {
                const revision = packet.instructions.length;
                reply.plan = revision === 0 ? '初版正在起草。' : '新版正在起草。';
                gate = process.env.REPLAN + revision;
            }
        } else if (stage === 'code') {
            assert.ok(args.includes('--resume'));
            assert.equal(args[args.indexOf('--resume') + 1], sessionId);
            reply.result = '已准备答案文件。';
            reply.changes = [{ path: 'answer.txt', before: '', after }];

            if (process.env.FILE_TASK) {
                reply.result = '已准备重命名和删除。';
                reply.changes = [
                    { operation: 'rename', path: 'old.txt', destination: 'answer.txt' },
                    { operation: 'delete', path: 'obsolete.txt' }
                ];
            }

            if (process.env.REPLAN) {
                assert.equal(packet.plan, '新版正在起草。');
            }
        } else {
            assert.equal(args.includes('--resume'), false);
            sessionId = 'independent-' + stage + '-' + packet.round;
            reply.verdict = 'accept';
            reply.reason = stage + ' 核对无误。';

            if (stage === 'code_review') {
                if (process.env.FILE_TASK) {
                    assert.equal(packet.changes[0].operation, 'rename');
                    assert.equal(packet.changes[1].operation, 'delete');
                } else {
                    assert.equal(packet.changes[0].after, after);
                }

                if (bManual) {
                    reply.verdict = 'revise';
                    reply.reason = '请人工确认第 ' + packet.round + ' 轮答案格式。';
                }
            }
        }

        text = JSON.stringify(reply);
    }

    appendFileSync(process.env.CALLS, model + ' ' + stage + '\n');
    const response = JSON.stringify({ model, sessionId, text });

    if (gate) {
        const split = response.indexOf('。');
        assert.ok(split > 0);
        process.stdout.write(response.slice(0, split));
        timer = setInterval(finishPlan, 40, gate, response.slice(split));
    } else {
        console.log(response);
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

    const executablePath = options.filter(Boolean).find(existsSync);
    assert.ok(executablePath, '请通过 WORKBENCH_BROWSER 指定 Chrome 或 Edge。');

    return executablePath;
}

function isolate(root, bManual) {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.cjs'), fixture);
    writeFileSync(join(root, 'stub.cmd'), shim);

    const core = join(root, 'Saved', 'Core');
    mkdirSync(core, { recursive: true });

    const config = {
        id: randomUUID(), revision: 1, name: '隔离入口', template: bManual ? 'codex' : 'custom', executable: join(root, 'stub.cmd'),
        versionArgs: ['--version'], helpArgs: ['--help'], format: 'json',
        runArgs: ['run', '--model', '{model}'], resumeArgs: ['run', '--model', '{model}', '--resume', '{session}'],
        models: [
            { provider: 'local', model: 'alpha', agentName: '起草员' },
            { provider: 'local', model: 'beta', agentName: '复审员' }
        ]
    };
    const check = { bReady: false, version: '', message: '尚未检查', checkedAt: '' };
    const registry = { schema: 1, entries: [{ config, check, verifications: [] }] };
    writeFileSync(join(core, 'cli-configs.json'), JSON.stringify(registry));

    return {
        PATH: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, ProgramFiles: root,
        TEMP: root, TMP: root, HOME: root, CODEX_HOME: root, SystemRoot: process.env.SystemRoot,
        AGENT_WORKBENCH_SAVED: join(root, 'Saved'), CALLS: join(root, 'calls.txt'), PORT: '0'
    };
}

function button(container, name) {

    return container.getByRole('button', { name, exact: true });
}

function fitsViewport() {

    const overflow = [];

    for (const item of document.querySelectorAll('html, dialog[open], .execution, .messages, .changes')) {
        if (item.scrollWidth > item.clientWidth) {
            overflow.push(item.className);
        }
    }

    return overflow;
}

async function chooseOptions(page, bManual) {

    const author = page.getByRole('group', { name: /起草员.*alpha/ });
    const reviewer = page.getByRole('group', { name: /复审员.*beta/ });
    const fast = author.getByRole('combobox', { name: 'Fast 模式' });
    const effort = author.getByRole('combobox', { name: '能力等级' });

    if (bManual) {
        assert.equal(await fast.inputValue(), '');
        assert.equal(await effort.inputValue(), '');
        await fast.selectOption('false');
        await effort.selectOption('high');
        await fast.selectOption('');
        await effort.selectOption('');
        assert.equal(await fast.inputValue(), '');
        assert.equal(await effort.inputValue(), '');
        await fast.selectOption('true');
        await effort.selectOption('ultra');
        await reviewer.getByRole('combobox', { name: 'Fast 模式' }).selectOption('false');
        await reviewer.getByRole('combobox', { name: '能力等级' }).selectOption('medium');
        assert.equal(await fast.inputValue(), 'true');
        assert.equal(await effort.inputValue(), 'ultra');
    } else {
        assert.equal(await fast.isDisabled(), true);
        assert.equal(await effort.isDisabled(), true);
    }
}

async function configure(page, dialog, project) {

    await page.setViewportSize({ width: 375, height: 812 });
    await button(dialog, '配置构建与测试').click();
    assert.equal(await button(dialog, '确认执行').isDisabled(), true);
    await dialog.getByLabel('配置名称').fill('隔离构建配置');
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    await button(dialog, '确认保存配置').click();
    await dialog.getByText('已保存 · 隔离构建配置').waitFor();
    await dialog.getByLabel('项目目录').fill('');
    await dialog.getByText('已保存 · 隔离构建配置').waitFor({ state: 'hidden' });
    await dialog.getByLabel('项目目录').fill(project);
    await dialog.getByText('已保存 · 隔离构建配置').waitFor();
}

async function submit(page, project, bCheck, bManual, requirement = '创建 answer.txt 并写入 42。') {

    await page.getByLabel('任务名称').fill('隔离项目执行');
    await page.getByLabel('需求内容').fill(requirement);
    await page.getByText(/关联 CLI 模型/).click();
    await page.getByRole('checkbox', { name: /起草员.*local \/ alpha/ }).check();
    await page.getByRole('checkbox', { name: /复审员.*local \/ beta/ }).check();
    await chooseOptions(page, bManual);
    await button(page, '提交并执行').click();

    const dialog = page.getByRole('dialog', { name: '确认执行范围' });

    if (bManual) {
        await dialog.getByText(/起草员.*Fast 开启 · 能力等级 Ultra/).waitFor();
        await dialog.getByText(/复审员.*Fast 关闭 · 能力等级 Medium/).waitFor();
    }

    const build = dialog.getByRole('checkbox', { name: /npm run build/ });
    const test = dialog.getByRole('checkbox', { name: /npm test/ });
    assert.equal(await build.count(), 0);
    assert.equal(await test.count(), 0);
    await dialog.getByLabel('项目目录').fill(project);
    await dialog.getByText('将写入 ' + project).waitFor();
    await button(dialog, '配置构建与测试').waitFor();

    if (bCheck) {
        assert.equal(await build.isChecked(), false);
        assert.equal(await test.isChecked(), false);
        await configure(page, dialog, project);
        await build.check();
        await test.check();
        const limit = dialog.getByLabel('自动修复上限');
        assert.equal(await limit.inputValue(), '3');
        await limit.selectOption('2');
    } else {
        assert.equal(await build.count(), 0);
        assert.equal(await test.count(), 0);
    }

    await page.setViewportSize({ width: 375, height: 812 });
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    await button(dialog, '确认执行').click();
}

async function verifyResult(page) {

    await page.locator('.execution h2').filter({ hasText: /^完成/ }).waitFor();
    const log = page.locator('.messages');
    const agents = log.locator('.msg-agent');
    const sessions = agents.locator('.session-id');
    await sessions.nth(3).waitFor();
    assert.equal(await sessions.count(), 4);

    const expected = [
        ['起草员', 'author-session', '新增一个文本文件，核对内容为 42。'],
        ['复审员', 'independent-plan_review', 'plan_review 核对无误。'],
        ['起草员', 'author-session', '已准备答案文件。'],
        ['复审员', 'independent-code_review', 'code_review 核对无误。']
    ];

    for (const [name, session, receipt] of expected) {
        const agent = agents.filter({ hasText: receipt });
        assert.ok((await agent.innerText()).includes(name));
        assert.ok((await agent.locator('.session-id').innerText()).includes(session));
    }

    const changes = log.locator('.changes').first();
    await changes.locator('summary').click();
    assert.match(await changes.innerText(), /answer\.txt/);
    assert.match(await changes.innerText(), /42/);
    assert.deepEqual(await page.evaluate(fitsViewport), []);

    const response = await page.request.get(new URL('/api/tasks', page.url()).href);
    assert.equal(response.status(), 200);
    const tasks = await response.json();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].status, 'completed');

    return tasks[0].id;
}

async function verifyCandidate(page, target, round, after) {

    const panel = page.locator('.execution');
    await panel.getByRole('heading', { name: '代码复审 · 第 ' + round + ' 轮' }).waitFor();
    await panel.getByText(/已达到 1 轮上限/).waitFor();
    await button(panel, '人工采纳').waitFor();
    await page.locator('.messages .msg-agent').filter({ hasText: '请人工确认第 ' + round + ' 轮答案格式。' }).waitFor();

    const changes = panel.locator('.changes');

    if (await changes.getAttribute('open') === null) {
        await changes.locator('summary').click();
    }

    await changes.locator('pre').waitFor();
    assert.equal(await changes.locator('pre').textContent(), after);
    assert.equal(existsSync(target), false);
}

async function manualReview(page, target) {

    await verifyCandidate(page, target, 1, '42\n');
    const panel = page.locator('.execution');
    const revise = button(panel, '提交修改意见');
    assert.equal(await revise.isDisabled(), true);
    await panel.getByLabel('修改意见').fill('请给答案添加前缀。');
    await revise.click();

    await verifyCandidate(page, target, 2, '答案：42\n');
    await page.locator('.messages .msg-user').filter({ hasText: '请给答案添加前缀。' }).waitFor();
    await button(panel, '人工采纳').click();
    await panel.locator('h2').filter({ hasText: /^完成/ }).waitFor();
    assert.equal(readFileSync(target, 'utf8'), '答案：42\n');
}

async function automaticReview(page, target) {

    const id = await verifyResult(page);
    assert.equal(readFileSync(target, 'utf8'), '42\n');

    await page.reload();
    assert.equal(await verifyResult(page), id);
    const context = page.context();
    const url = page.url();
    await page.close();

    const reopened = await context.newPage();
    await reopened.goto(url);
    assert.equal(await verifyResult(reopened), id);
    const usage = reopened.getByText('本次执行用量', { exact: true });
    await usage.click();
    const calls = reopened.getByRole('row', { name: /^调用次数/ });
    assert.deepEqual(await calls.getByRole('cell').allTextContents(), ['4', '1', '1', '1', '1']);
    assert.match(await reopened.getByRole('row', { name: /^输入 Token/ }).innerText(), /未知/);
    await reopened.setViewportSize({ width: 390, height: 740 });
    assert.deepEqual(await reopened.evaluate(fitsViewport), []);
}

async function acceptInstruction(dialog) {

    assert.match(dialog.message(), /中止当前调用/);
    await dialog.accept();
}

async function sendReminderPreview(sequence, route) {

    const entries = [];
    const now = Date.now();

    for (const reminderMinutes of [10, 30, 60, 120]) {
        const startedAt = now - (reminderMinutes * 60000);
        const timing = { startedAt, lastActivityAt: 0, reminderMinutes };
        entries.push({ name: `成员 ${reminderMinutes}`, text: '', timing });
    }

    const finished = { ...entries[0].timing, finishedAt: now };
    entries.push({ name: '已完成成员', text: '', timing: finished });
    entries.push({ name: '无计时器的输出', text: '固定时间样例', startedAt: 946684800000 });

    await route.fulfill({
        contentType: 'text/event-stream',
        body: `event: output\ndata: ${JSON.stringify({ sequence, entries })}\n\n`
    });
}

async function sendReminderFeed(taskId, route) {

    const reminders = [
        { taskId, name: '长任务测试模型', minutes: 60 },
        { taskId: '', name: '手动验证模型', minutes: 30 }
    ];
    await route.fulfill({
        contentType: 'text/event-stream',
        body: `event: ready\ndata: {}\n\nevent: reminders\ndata: ${JSON.stringify(reminders)}\n\n`
    });
}

async function verifyReminderPreview(page, preview) {

    const response = await page.request.get(new URL('/api/tasks', page.url()).href);
    const [task] = await response.json();
    const stream = '**/api/tasks/*/stream';
    const feed = '**/api/events';
    const handler = sendReminderPreview.bind(null, task.sequence);
    const notices = sendReminderFeed.bind(null, task.id);
    await page.route(stream, handler);
    await page.route(feed, notices);
    await page.reload();
    await preview.getByText('已完成成员').waitFor();
    const fixed = preview.locator('time').last();
    assert.equal(await fixed.getAttribute('datetime'), '2000-01-01T00:00:00.000Z');
    assert.match(await fixed.innerText(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    const reminders = preview.locator('.silence-reminder');
    assert.equal(await reminders.count(), 4);

    for (const duration of ['10 分钟', '30 分钟', '1 小时', '2 小时']) {
        await preview.getByText(`连续无有效输出已满 ${duration}，模型可能仍在工作，不会自动中断。`).waitFor();
    }

    const banner = page.locator('.surface > .model-reminders');
    await banner.getByText('长任务测试模型 连续无有效输出已满 1 小时，仍在等待回复。').waitFor();
    assert.equal(await banner.getByRole('button').innerText(), '「' + task.title + '」');
    assert.match(await page.title(), /2 个模型等待输出.*1 小时/);
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    await page.setViewportSize({ width: 1280, height: 800 });
    await button(page, '切换侧栏').click();
    await button(page, 'CLI 管理').click();
    const dialog = page.getByRole('dialog', { name: 'CLI 管理' });
    await dialog.getByText('手动验证模型 连续无有效输出已满 30 分钟，仍在等待回复。').waitFor();
    assert.doesNotMatch(await dialog.innerText(), /长任务测试模型/);
    await button(dialog, '关闭 CLI 管理').click();
    await page.setViewportSize({ width: 375, height: 812 });
    await preview.getByText('连续无有效输出满 30 分钟时提醒').waitFor();
    await preview.getByText('收到新输出前不再提醒').waitFor();
    await page.unroute(stream, handler);
    await page.unroute(feed, notices);
}

async function replan(page, gate, target) {

    const preview = page.locator('.live-output');
    const log = page.locator('.messages');
    await preview.getByText('初版正在起草').waitFor();
    const badges = page.locator('.member-strip .member-badge');
    assert.deepEqual(await badges.allInnerTexts(), ['忙碌中', '空闲']);
    await page.locator('.execution').getByText('项目配置 · 隔离构建配置').waitFor();
    await page.locator('.execution').getByText('自动修复 · 0 / 2 轮').waitFor();
    const timing = preview.locator('.run-timing');
    assert.match(await timing.innerText(), /已运行.*上次输出距今/s);
    assert.match(await timing.innerText(), /连续无有效输出满 10 分钟时提醒/);
    assert.doesNotMatch(await timing.innerText(), /时限|超时/);
    assert.doesNotMatch(await log.innerText(), /初版正在起草/);
    await verifyReminderPreview(page, preview);
    await page.reload();
    await preview.getByText('初版正在起草').waitFor();
    assert.equal(await preview.locator('.silence-reminder').count(), 0);
    assert.equal(await page.locator('.surface > .model-reminders').innerText(), '');
    assert.doesNotMatch(await page.title(), /模型等待输出/);
    assert.match(await timing.innerText(), /已运行.*上次输出距今/s);
    const input = page.getByLabel('会话消息');
    await input.fill('当前进度如何？');
    await input.press('Enter');
    await log.locator('.msg-agent').filter({ hasText: '当前处于制定方案阶段。' }).waitFor();
    await preview.getByText('初版正在起草').waitFor();
    await input.fill('改写为 43。');
    page.once('dialog', acceptInstruction);
    await button(page, '追加需求').click();
    await preview.getByText('新版正在起草').waitFor();
    await log.locator('.msg-user').filter({ hasText: '改写为 43。' }).waitFor();
    assert.doesNotMatch(await log.innerText(), /正在起草/);
    assert.equal(existsSync(target), false);
    writeFileSync(gate + '1', '');

    await page.locator('.execution h2').filter({ hasText: /^完成/ }).waitFor();
    assert.equal(await preview.count(), 0);
    assert.deepEqual(await badges.allInnerTexts(), ['空闲', '空闲']);
    assert.equal(readFileSync(target, 'utf8'), '43\n');
    const history = await log.innerText();
    assert.doesNotMatch(history, /初版正在起草/);
    assert.match(history, /新版正在起草。/);
    assert.match(history, /npm run build 通过。[\s\S]*build-success[\s\S]*npm test 通过。[\s\S]*test-success/);
    assert.deepEqual(await page.evaluate(fitsViewport), []);
}

function gitPath() {

    let executable = '';

    for (const directory of process.env.PATH.split(delimiter)) {
        if (isAbsolute(directory)) {
            const candidate = join(directory, 'git.exe');

            if (existsSync(candidate)) {
                executable = candidate;
                break;
            }
        }
    }

    assert.ok(executable, 'Git 验收需要 PATH 中的 git.exe。');

    return executable;
}

function localGit(env, project, ...args) {

    assert.equal(project, join(env.HOME, 'isolated project'));
    const options = { cwd: project, env, windowsHide: true, encoding: 'utf8', timeout: 10000 };
    const flags = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false'];

    return execFileSync(env.FIXTURE_GIT, [...flags, ...args], options).trim();
}

function baseline(env, project) {

    localGit(env, project, 'init', '--quiet', '--template=', '.');
    assert.ok(existsSync(join(project, '.git', 'HEAD')));
    localGit(env, project, 'config', '--local', 'user.name', 'UI Fixture');
    localGit(env, project, 'config', '--local', 'user.email', 'ui@example.invalid');
    localGit(env, project, 'config', '--local', 'core.autocrlf', 'false');
    writeFileSync(join(project, 'old.txt'), '42\n');
    writeFileSync(join(project, 'obsolete.txt'), 'old\n');
    localGit(env, project, 'add', '--', 'old.txt', 'obsolete.txt');
    localGit(env, project, 'commit', '-qm', 'baseline');
}

function verifyOriginal(project) {

    assert.equal(readFileSync(join(project, 'old.txt'), 'utf8'), '42\n');
    assert.equal(readFileSync(join(project, 'obsolete.txt'), 'utf8'), 'old\n');
    assert.equal(existsSync(join(project, 'answer.txt')), false);
}

async function approveGit(project, expected, dialog) {

    assert.equal(dialog.type(), 'confirm');
    assert.ok(dialog.message().includes(project));
    assert.ok(dialog.message().includes(expected));
    await dialog.accept();
}

async function versionChanges(page, env, project) {

    const panel = page.locator('.execution');
    const git = localGit.bind(null, env, project);
    const base = git('rev-parse', 'HEAD');
    await button(panel, '人工采纳').waitFor();
    await panel.getByText(/复审已通过。包含删除或重命名/).waitFor();
    await panel.getByText('重命名 · old.txt → answer.txt').waitFor();
    await panel.getByText('删除文件 · obsolete.txt').waitFor();
    verifyOriginal(project);
    assert.equal(git('status', '--porcelain'), '');
    await button(panel, '人工采纳').click();
    await button(panel, '预览 Git 差异').click();
    const diff = await panel.locator('.git-diff').innerText();

    for (const name of ['old.txt', 'obsolete.txt', 'answer.txt']) {
        assert.ok(diff.includes(name));
    }

    assert.equal(existsSync(join(project, 'old.txt')), false);
    assert.equal(existsSync(join(project, 'obsolete.txt')), false);
    assert.equal(readFileSync(join(project, 'answer.txt'), 'utf8'), '42\n');
    assert.equal(git('rev-parse', 'HEAD'), base);
    assert.equal(git('diff', '--cached', '--name-only'), '');
    assert.deepEqual(await page.evaluate(fitsViewport), []);

    const message = 'Rename and remove fixture files';
    await panel.getByLabel('提交说明').fill(message);
    page.once('dialog', approveGit.bind(null, project, message));
    await button(panel, '本地提交').click();
    await button(panel, '回滚提交').waitFor();
    const commit = git('rev-parse', 'HEAD');
    assert.equal(git('rev-parse', 'HEAD^'), base);
    assert.equal(git('log', '-1', '--format=%s'), message);
    assert.equal(git('status', '--porcelain'), '');
    await panel.getByText('Git · 已提交 ' + commit).waitFor();

    page.once('dialog', approveGit.bind(null, project, commit));
    await button(panel, '回滚提交').click();
    await panel.getByText(/^已回滚 /).waitFor();
    await page.reload();
    await page.locator('.git-panel').getByText('已回滚 ' + git('rev-parse', 'HEAD')).waitFor();
    assert.equal(git('rev-parse', 'HEAD^'), commit);
    assert.equal(git('diff', '--name-only', base, 'HEAD'), '');
    assert.equal(git('status', '--porcelain'), '');
    verifyOriginal(project);
    assert.deepEqual(await page.evaluate(fitsViewport), []);
}

async function exercise(context, url, root, env, bManual) {

    const { REPLAN: gate, CALLS: calls } = env;
    const project = join(root, 'isolated project');
    mkdirSync(project);

    if (gate) {
        const scripts = { build: 'echo build-success', test: 'echo test-success' };
        writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts }));
    } else if (env.FILE_TASK) {
        baseline(env, project);
    }

    const page = await context.newPage();
    await page.goto(url);
    await button(page, '切换侧栏').click();
    await submit(page, project, Boolean(gate), bManual, env.FILE_TASK);
    const target = join(project, 'answer.txt');
    const expected = [
        'alpha verify', 'beta verify', 'alpha plan', 'beta plan_review', 'alpha code', 'beta code_review'
    ];

    if (gate) {
        await replan(page, gate, target);
        expected.splice(3, 0, 'alpha lead', 'alpha plan');
    } else if (env.FILE_TASK) {
        await versionChanges(page, env, project);
    } else if (bManual) {
        await manualReview(page, target);
        expected.push('alpha code', 'beta code_review');
    } else {
        await automaticReview(page, target);
    }

    assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), expected);
}

function collectError(errors, event) {

    errors.push(event.error().message);
}

async function run(bManual, bReplan = false, bGit = false) {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb execution ui '));
    const env = isolate(root.path, bManual);

    if (bGit) {
        env.FILE_TASK = '将 old.txt 重命名为 answer.txt，删除 obsolete.txt。';
        env.FIXTURE_GIT = gitPath();
        env.PATH += delimiter + dirname(env.FIXTURE_GIT);
        env.GIT_CONFIG_NOSYSTEM = '1';
        env.GIT_CONFIG_GLOBAL = join(root.path, 'empty.gitconfig');
        env.GIT_CEILING_DIRECTORIES = root.path;
        env.GIT_TERMINAL_PROMPT = '0';
    }

    if (bReplan) {
        env.REPLAN = join(root.path, 'release-');
        env.PATH += ';' + join(env.SystemRoot, 'System32');
    }

    if (bManual) {
        env.MANUAL = '1';
        const settings = { planReviewLimit: 1, codeReviewLimit: 1 };
        writeFileSync(join(env.AGENT_WORKBENCH_SAVED, 'Core', 'settings.json'), JSON.stringify(settings));
    }

    const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
    const child = spawn(process.execPath, [main, '--tray'], {
        env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, timeout: 60000
    });
    const closed = once(child, 'close');

    try {
        const lines = createInterface({ input: child.stdout });
        const first = await lines[Symbol.asyncIterator]().next();
        assert.match(first.value, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        const context = await browser.newContext();
        context.setDefaultTimeout(12000);
        const errors = [];
        context.on('weberror', collectError.bind(null, errors));

        try {
            await exercise(context, first.value, root.path, env, bManual);
        } catch (error) {
            for (const page of context.pages()) {
                console.error(await page.locator('body').innerText(), errors);
            }

            throw error;
        }

        assert.deepEqual(errors, []);
    } finally {
        await browser.close();

        if (child.exitCode === null) {
            child.stdin.end('stop\n');
        }

        assert.equal((await closed)[0], 0);
    }
}

await run(false);
await run(true);
await run(false, true);
await run(false, false, true);
console.log('执行验收通过，已覆盖验证、会话续接、独立复审、到限修改、人工采纳、项目写入、实时预览、追加需求、构建测试、删除与重命名、Git 差异预览与提交回滚、刷新重开和窄屏显示。');
