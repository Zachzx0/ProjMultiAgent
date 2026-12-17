import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const main = resolve(import.meta.dirname, '../dist/server/main.js');
const draftTitle = '隔离验证 · 持续编辑';
const draftContent = '此任务正文不会交给模型。\n  保留本行缩进。';
const reviewer = /方案审核员 · 团队入口 · local \/ beta/;
const shim = '"%_prog%" "%dp0%\\node_modules\\fixture\\index.cjs" %*';
const fixture = [
    "const { appendFileSync, existsSync, readFileSync } = require('node:fs');",
    "const args = process.argv.slice(2);",
    "if (args[0] === '--version') {",
    "    console.log('fixture 1.2.3');",
    "} else if (args[0] === 'exec' && args[1] === '--help') {",
    "    console.log('exec --skip-git-repo-check --sandbox --json --model');",
    "} else if (args[0] === '--help') {",
    "    console.log('usage: run --model --print --output-format --tools --resume');",
    "} else {",
    "    const prompt = readFileSync(0, 'utf8').trim();",
    "    const token = /[0-9a-f-]{36}$/.exec(prompt);",
    "    const model = args[args.indexOf('--model') + 1];",
    "    appendFileSync(process.env.CALLS, model + '\\n');",
    "    if (model === 'beta') {",
    "        const signal = new Int32Array(new SharedArrayBuffer(4));",
    "        const deadline = Date.now() + 15000;",
    "",
    "        while (!existsSync(process.env.CALLS + '.release')) {",
    "            if (Date.now() >= deadline) {",
    "                throw new Error('等待重开工作台超时');",
    "            }",
    "",
    "            Atomics.wait(signal, 0, 0, 20);",
    "        }",
    "    }",
    "",
    "    console.log(JSON.stringify({ result: token[0], model, session_id: 'fixture-id' }));",
    "}"
].join('\n');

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

function isolate(root) {

    const folder = join(root, 'node_modules', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.cjs'), fixture);
    writeFileSync(join(root, 'stub.cmd'), shim);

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

    for (const item of document.querySelectorAll('html, dialog, .cli-body, .sheet, .preparation')) {
        if (item.scrollWidth > item.clientWidth) {
            overflow.push(item.className);
        }
    }

    return overflow;
}

async function checkScan(page, dialog, root) {

    await dialog.getByText('尚未发现 CLI').waitFor();
    writeFileSync(join(root, 'claude.cmd'), shim);
    await button(dialog, '扫描本机').click();
    await dialog.getByText('本机就绪').waitFor();
    assert.equal(await dialog.getByRole('article').count(), 1);

    await button(dialog, '新增 CLI').click();
    await dialog.getByLabel('CLI 名称').fill('手工入口');
    await dialog.getByLabel('名称或路径').fill('claude');
    await button(dialog, '模板填充').click();
    await dialog.getByText(/已填入候选入口/).waitFor();
    assert.equal(await dialog.getByLabel('CLI 名称').inputValue(), '手工入口');
    assert.equal(await dialog.getByLabel('可执行文件').inputValue(), join(root, 'claude.cmd'));
    assert.match(await dialog.getByLabel('运行参数').inputValue(), /--model\n\{model\}/);

    await page.setViewportSize({ width: 375, height: 812 });
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    await page.setViewportSize({ width: 1200, height: 850 });
}

const harnessArgs = ['headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'never'];

async function scanAutomaticDsh(root, route) {

    const config = {
        id: 'dsh-ui-fixture', template: 'dsh', format: 'dsh', revision: 1, name: 'DeepSeek Harness',
        executable: join(root, 'dsh.cmd'), versionArgs: ['--version'], helpArgs: ['headless', '--help'],
        runArgs: [...harnessArgs, '-'],
        resumeArgs: [...harnessArgs, '--session-id', '{session}', '-'],
        models: [{ provider: 'deepseek', model: 'deepseek-v4.1-flash' }]
    };
    const check = { bReady: true, version: '1.2.3', message: '已读取默认模型', checkedAt: '2026-12-14T00:00:00Z' };
    const incomplete = {
        config: { ...config, id: 'dsh-ui-incomplete', name: '待补充的 Harness', models: [] },
        check: { ...check, bReady: false, bNeedsConfiguration: true, message: '请先在 DeepSeek Harness 登录。' },
        verifications: []
    };

    await route.fulfill({ json: { templates: [], entries: [{ config, check, verifications: [] }, incomplete] } });
}

async function saveAutomaticDsh(saved, route) {

    const config = route.request().postDataJSON();
    saved.push(config);

    await route.fulfill({ json: {
        config, check: { bReady: false, version: '', message: '', checkedAt: '' }, verifications: []
    } });
}

async function checkAutomaticDsh(context, url, root) {

    const page = await context.newPage();
    const saved = [];

    try {
        await page.route('**/api/cli/scan', scanAutomaticDsh.bind(null, root));
        await page.route('**/api/cli/save', saveAutomaticDsh.bind(null, saved));
        await page.goto(url);
        await button(page, 'CLI 管理').click();
        const dialog = page.getByRole('dialog', { name: 'CLI 管理' });
        await button(dialog, '扫描本机').click();

        const incomplete = dialog.getByRole('article', { name: '待补充的 Harness' });
        await incomplete.getByText('已识别，待补充信息').waitFor();
        await incomplete.getByText(/请先在 DeepSeek Harness 登录/).waitFor();
        await incomplete.getByText(/查看上方检查结果，处理后重新扫描本机/).waitFor();
        await button(incomplete, '编辑').click();
        await dialog.getByText(/请在 DeepSeek Harness 中设置默认模型/).waitFor();
        assert.equal(await button(dialog, '添加模型').count(), 0);
        await button(dialog, '取消').click();

        const ready = dialog.getByRole('article', { name: 'DeepSeek Harness' });
        await ready.getByText('deepseek / deepseek-v4.1-flash').waitFor();
        await button(ready, '编辑').click();
        const provider = dialog.getByLabel('服务商 1');
        const model = dialog.getByLabel('模型 1', { exact: true });
        assert.equal(await provider.inputValue(), 'deepseek');
        assert.equal(await model.inputValue(), 'deepseek-v4.1-flash');
        assert.equal(await provider.isEditable(), false);
        assert.equal(await model.isEditable(), false);
        assert.equal(await button(dialog, '移除模型 1').count(), 0);
        assert.equal(await dialog.getByLabel('运行参数').count(), 0);
        assert.equal(await dialog.getByLabel('输出格式').count(), 0);
        await dialog.getByLabel('Agent 名称 1').fill('默认模型 Agent');
        await dialog.getByLabel('CLI 名称').fill('团队 Harness');
        await dialog.getByLabel('可执行文件').fill(join(root, 'renamed-dsh.cmd'));
        await button(dialog, '保存配置').click();
        const updated = dialog.getByRole('article', { name: '团队 Harness' });
        await updated.getByText('默认模型 Agent').waitFor();

        assert.equal(saved.length, 1);
        assert.equal(saved[0].executable, join(root, 'renamed-dsh.cmd'));
        assert.equal(saved[0].format, 'dsh');
        assert.deepEqual(saved[0].helpArgs, ['headless', '--help']);
        assert.deepEqual(saved[0].runArgs, [...harnessArgs, '-']);
        assert.deepEqual(saved[0].resumeArgs, [...harnessArgs, '--session-id', '{session}', '-']);
    } finally {
        await page.close();
    }
}

async function configure(dialog, root) {

    await dialog.getByLabel('内置模板').selectOption('custom');
    assert.equal(await dialog.getByLabel('CLI 名称').inputValue(), '手工入口');
    await dialog.getByLabel('可执行文件').fill(join(root, 'stub.cmd'));
    await dialog.getByLabel('输出格式').selectOption('json');
    await dialog.getByLabel('运行参数').fill('run\n--model\n{model}');
    await button(dialog, '保存配置').click();

    const original = dialog.getByRole('article', { name: '手工入口' });
    await original.getByText(/尚未绑定模型/).waitFor();
    await button(original, '编辑').click();
    await dialog.getByLabel('内置模板').selectOption('dsh');
    assert.equal(await dialog.getByLabel('输出格式').inputValue(), 'text');
    await button(dialog, '保存配置').click();
    await button(original, '本机检查').click();
    await original.getByText('已识别，参数待配置').waitFor();
    await original.getByText(/1\.2\.3.*\{model\}/).waitFor();
    await button(original, '编辑').click();
    await dialog.getByLabel('内置模板').selectOption('claude');
    await dialog.getByLabel('CLI 名称').fill('测试入口');

    for (const [index, model] of ['alpha', 'beta', 'unused'].entries()) {
        await button(dialog, '添加模型').click();
        await dialog.getByLabel('服务商 ' + (index + 1)).fill('local');
        await dialog.getByLabel('模型 ' + (index + 1), { exact: true }).fill(model);
    }

    await dialog.getByLabel('Agent 名称 1').fill('方案起草员');
    await dialog.getByLabel('Agent 名称 2').fill('方案审核员');
    await button(dialog, '保存配置').click();
    await dialog.getByRole('article', { name: '测试入口' }).waitFor();
}

async function verifyModel(dialog, calls) {

    const item = dialog.getByRole('article', { name: '测试入口' });
    await button(item, '本机检查').click();
    await item.getByText('本机就绪').waitFor();
    assert.equal(existsSync(calls), false);

    await item.getByRole('checkbox', { name: /方案起草员.*local \/ alpha/ }).check();
    await button(dialog, '验证所选 (1)').click();
    await item.getByText('验证通过').waitFor();
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\n');
}

async function renameVerifiedAgent(dialog, calls) {

    const item = dialog.getByRole('article', { name: '测试入口' });
    await button(item, '编辑').click();
    assert.equal(await dialog.getByLabel('Agent 名称 1').inputValue(), '方案起草员');
    await dialog.getByLabel('CLI 名称').fill('团队入口');
    await dialog.getByLabel('Agent 名称 1').fill('方案设计师');
    await button(dialog, '保存配置').click();

    const renamed = dialog.getByRole('article', { name: '团队入口' });
    await renamed.getByText('本机就绪').waitFor();
    const model = renamed.getByRole('listitem').filter({ hasText: '方案设计师' });
    await model.getByText('local / alpha').waitFor();
    await model.getByText('验证通过').waitFor();
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\n');
}

async function oldOverview(route) {

    const response = await route.fetch();
    const data = await response.json();
    delete data.bSupportsTaskOptions;
    await route.fulfill({ json: data });
}

async function selectAgent(page) {

    assert.equal(await page.getByLabel('任务名称').inputValue(), '隔离验证');
    await page.getByLabel('需求内容').fill('此任务正文不会交给模型。');
    await page.route('**/api/cli', oldOverview, { times: 1 });
    await page.getByText(/关联 CLI 模型/).click();
    await page.getByText(/当前后台仅支持选择模型/).waitFor();
    await page.getByRole('checkbox', { name: /方案审核员 · 测试入口 · local \/ beta/ }).check();
    assert.equal(await page.locator('.member-options').count(), 0);
    await page.locator('.picker summary').click();
    await page.locator('.picker summary').click();
    await page.getByRole('combobox', { name: '能力等级' }).selectOption('xhigh');
    await page.getByRole('combobox', { name: 'Fast 模式' }).selectOption('true');
}

function recordAutosave(writes, request) {

    if (request.method() === 'PUT') {
        const path = new URL(request.url()).pathname;

        if (path.startsWith('/api/drafts/')) {
            writes.push(path);
        }
    }
}

async function editForFiveSeconds(page, writes, content) {

    const previous = writes.length;
    const field = page.getByLabel('需求内容');

    await field.fill(content.slice(0, -4));

    for (let second = 1; second <= 4; second++) {
        await page.clock.runFor(1000);
        await field.fill(content.slice(0, content.length - 4 + second));
    }

    await page.clock.runFor(999);
    assert.equal(writes.length, previous);
    const [response] = await Promise.all([
        page.waitForResponse(/\/api\/drafts\/[\da-f-]{36}$/),
        page.clock.runFor(1)
    ]);

    assert.equal(response.status(), 200);
    const draft = await response.json();
    assert.equal(draft.status, 'draft');
    assert.equal(draft.content, content);
    assert.equal(writes.length, previous + 1);
    await page.getByText(/已自动保存/).waitFor();

    return draft;
}

async function verifyAutosave(page, calls, writes) {

    await button(page, '关闭侧栏').click();
    await page.getByRole('checkbox', { name: /方案设计师 · 团队入口 · local \/ alpha.*已验证/ }).waitFor();
    const selected = page.getByRole('checkbox', { name: reviewer });
    assert.equal(await selected.isChecked(), true);
    const fast = page.getByRole('combobox', { name: 'Fast 模式' });
    const effort = page.getByRole('combobox', { name: '能力等级' });
    assert.equal(await fast.inputValue(), 'true');
    assert.equal(await effort.inputValue(), 'xhigh');
    assert.deepEqual(await page.evaluate(fitsViewport), []);

    const first = await editForFiveSeconds(page, writes, '此任务正文不会交给模型。');
    assert.equal(first.choices[0].bFast, true);
    assert.equal(first.choices[0].effort, 'xhigh');
    await page.getByLabel('任务名称').fill(draftTitle);
    const latest = await editForFiveSeconds(page, writes, draftContent);
    assert.equal(latest.id, first.id);
    assert.equal(latest.title, draftTitle);
    assert.equal(latest.choices.length, 1);
    assert.equal(latest.choices[0].model, 'beta');

    await fast.selectOption('false');
    const [response] = await Promise.all([
        page.waitForResponse(/\/api\/drafts\/[\da-f-]{36}$/),
        page.clock.runFor(5000)
    ]);
    const updated = await response.json();
    assert.equal(updated.choices[0].bFast, false);
    assert.equal(updated.choices[0].effort, 'xhigh');
    await page.getByText(/已自动保存/).waitFor();
    await page.clock.runFor(10000);
    assert.deepEqual(writes, Array(3).fill('/api/drafts/' + first.id));
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\n');

    return first.id;
}

async function verifySingleTask(page, id, status) {

    const response = await page.request.get(new URL('/api/tasks', page.url()).href);
    assert.equal(response.status(), 200);
    const tasks = await response.json();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].id, id);
    assert.equal(tasks[0].status, status);
}

function isSubmission(response) {

    let bSubmission = false;

    if (response.request().method() === 'POST') {
        bSubmission = new URL(response.url()).pathname === '/api/tasks';
    }

    return bSubmission;
}

async function submitRestoredDraft(page, id, calls) {

    await verifySingleTask(page, id, 'draft');
    assert.equal(await page.getByLabel('任务名称').inputValue(), draftTitle);
    assert.equal(await page.getByLabel('需求内容').inputValue(), draftContent);
    await page.getByText(/关联 CLI 模型/).click();
    assert.equal(await page.getByRole('checkbox', { name: reviewer }).isChecked(), true);
    assert.equal(await page.getByRole('combobox', { name: 'Fast 模式' }).inputValue(), 'false');
    assert.equal(await page.getByRole('combobox', { name: '能力等级' }).inputValue(), 'xhigh');
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\n');

    const [response] = await Promise.all([
        page.waitForResponse(isSubmission),
        button(page, '保存草稿').click()
    ]);

    assert.equal(response.status(), 201);
    const task = await response.json();
    assert.equal(task.id, id);
    assert.equal(task.status, 'preparing');
    await page.getByRole('heading', { name: /正在验证模型/ }).waitFor();

    // 等模拟 CLI 确实开始调用再关页。重开并读取进度前，CLI 不会返回。
    const deadline = Date.now() + 5000;

    while (readFileSync(calls, 'utf8') === 'alpha\n') {
        assert.ok(Date.now() < deadline, '后台验证未启动');
        await delay(20);
    }

    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\n');
}

function recordInterrupt(requests, request) {

    if (new URL(request.url()).pathname.endsWith('/interrupt')) {
        requests.push(request);
    }
}

async function interruptVerification(page, id, calls) {

    const heading = page.getByRole('heading', { name: /正在验证模型/ });
    await heading.waitFor();
    await page.getByRole('progressbar', { name: '模型验证进度' }).waitFor();
    const timing = page.locator('.preparation .run-timing');
    await timing.getByText('连续无有效输出满 10 分钟时提醒').waitFor();
    await page.getByRole('list', { name: '成员状态' }).getByText('忙碌中').waitFor();
    assert.match(await page.locator('.preparation .live-output time').innerText(), /\d{2}:\d{2}:\d{2}$/);
    assert.doesNotMatch(await timing.innerText(), /时限|超时/);
    assert.equal(await page.locator('.preparation .live-output pre').count(), 0);
    await verifySingleTask(page, id, 'preparing');

    const requests = [];
    page.on('request', recordInterrupt.bind(null, requests));
    const interrupt = button(page, '中断任务');
    const dialog = page.locator('dialog[open]').filter({ hasText: '确认中断任务？' });
    await interrupt.click();
    await button(dialog, '取消').click();
    await dialog.waitFor({ state: 'hidden' });
    await heading.waitFor();
    await verifySingleTask(page, id, 'preparing');
    assert.equal(requests.length, 0);

    await interrupt.click();
    await dialog.waitFor();
    assert.equal(requests.length, 0);
    await button(dialog, '确认中断').click();
    await page.locator('.preparation').getByText('验证已中断').waitFor();
    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(new URL(request.url()).pathname, '/api/tasks/' + id + '/interrupt');
    assert.equal(request.method(), 'POST');
    const payload = request.postDataJSON();
    assert.equal(payload.confirmed, true);
    assert.ok(Number.isInteger(payload.expectedSequence));
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\n');
}

async function verifySnapshot(page) {

    const summary = page.locator('.bindings summary');
    await summary.waitFor();

    const bCollapsed = await page.locator('.bindings:not([open])').isVisible();

    if (bCollapsed) {
        await summary.click();
    }

    const binding = page.locator('.bindings li');
    await binding.getByText('方案审核员 · 团队入口 · local / beta').waitFor();
    assert.equal(await binding.count(), 1);
    assert.match(await binding.innerText(), /Fast 关闭 · 能力等级 Extra High/);
}

async function interruptedMessages(page, id) {

    await page.locator('.preparation').getByText('验证已中断').waitFor();
    await verifySingleTask(page, id, 'interrupted');
    const log = page.locator('.messages[role="log"]');
    await log.locator('.msg-user').first().waitFor();
    await log.locator('.msg-dispatch').filter({ hasText: '核对 local / beta' }).first().waitFor();
    await log.locator('.system-line').filter({ hasText: '中断' }).last().waitFor();
    assert.match(await log.locator('.system-line time').last().innerText(), /\d{2}:\d{2}:\d{2}$/);
    assert.equal(await log.locator('.requirement p').textContent(), draftContent);

    return log.locator('.msg-user, .msg-dispatch, .system-line').allInnerTexts();
}

function conversationOrder(elements) {

    const roles = [];

    for (const element of elements) {
        if (element.matches('.msg-user')) {
            roles.push('user');
        } else if (element.matches('.msg-dispatch')) {
            roles.push('dispatch');
        } else {
            roles.push('agent');
        }
    }

    return roles;
}

async function verifyConversation(page) {

    const log = page.locator('.messages[role="log"]');
    const agent = log.locator('.msg-agent').filter({ hasText: '方案审核员' });
    await agent.waitFor();
    assert.match(await agent.innerText(), /local \/ beta/);
    assert.match(await agent.locator('p').innerText(), /^验证通过。/);

    const messages = log.locator('.msg-user, .msg-dispatch, .msg-agent');
    const roles = await messages.evaluateAll(conversationOrder);
    assert.deepEqual(roles, ['user', 'dispatch', 'user', 'dispatch', 'dispatch', 'agent', 'dispatch']);
    const timestamps = await messages.locator('.speaker time').allInnerTexts();
    assert.equal(timestamps.length, roles.length);

    for (const timestamp of timestamps) {
        assert.match(timestamp, /^(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}:\d{2}$/);
    }

    await log.locator('.msg-dispatch').last().getByText('已通过全部模型验证。').waitFor();
}

async function verifyBinding(page, id, calls) {

    writeFileSync(calls + '.release', '');
    await button(page, '继续验证').click();
    await verifyConversation(page);
    await verifySnapshot(page);
    await page.locator('.bindings li').getByText('已验证').waitFor();
    await page.locator('.bindings li').getByText('空闲').waitFor();
    await page.locator('.bindings summary').click();
    await button(page, '开始执行').click();
    const dialog = page.getByRole('dialog', { name: '确认执行范围' });
    await dialog.getByText(/方案审核员.*Fast 关闭 · 能力等级 Extra High/).waitFor();
    await button(dialog, '取消').click();
    await verifySingleTask(page, id, 'ready');
    assert.equal(await page.locator('.requirement p').textContent(), draftContent);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\nbeta\nbeta\n');
    assert.deepEqual(await page.evaluate(fitsViewport), []);
}

async function showVerificationSnapshot(task, route) {

    await route.fulfill({ json: task });
}

async function captureRetry(requests, route) {

    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 409, json: { message: '已拦截验证请求' } });
}

async function checkCodexReselection(context, url, id) {

    const page = await context.newPage();
    const path = `/api/tasks/${id}`;
    const response = await page.request.get(new URL(path, url).href);
    const task = await response.json();
    const [reviewerChoice] = task.choices;
    const [reviewerBinding] = task.bindings;
    const astra = { provider: 'OpenAI', model: 'gpt-6.3-astra' };
    const sol = { provider: 'OpenAI', model: 'gpt-6.2-sol' };
    const first = { ...astra, id: 'removed', revision: 7, bFast: true, effort: 'high' };
    const third = { ...sol, id: 'removed', revision: 7, bFast: false, effort: 'xhigh' };
    task.status = 'failed';
    task.choices = [first, reviewerChoice, third];
    task.preparation = { completed: 0, total: 3, message: '原配置已删除。' };

    const current = { id: 'new-codex', revision: 2 };
    const config = { ...reviewerBinding.config, ...current, template: 'codex', name: '新入口', models: [sol, astra] };
    const check = { bReady: true, version: '1.2.3' };
    const entries = [
        { config, check, verifications: [] },
        { config: reviewerBinding.config, check, verifications: [] },
        { config: { ...config, id: 'offline' }, check: { bReady: false, version: '0.9.0' }, verifications: [] },
        { config: { ...config, id: 'other', template: 'custom' }, check, verifications: [] }
    ];
    const requests = [];
    const overview = { entries, templates: [], bSupportsTaskOptions: true };
    await page.route(`**${path}`, showVerificationSnapshot.bind(null, task));
    await page.route('**/api/cli', showVerificationSnapshot.bind(null, overview));
    await page.route(`**${path}/retry`, captureRetry.bind(null, requests));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url);
    await page.locator('.bindings summary').click();
    const rows = page.locator('.bindings li');
    assert.deepEqual(await rows.locator('.badge').allInnerTexts(), ['待验证', '待验证', '待验证']);
    assert.equal(await rows.locator('.member-badge').count(), 3);
    assert.match(await rows.nth(1).innerText(), /local \/ beta/);
    await page.locator('.bindings summary').click();

    await button(page, '调整模型').click();
    const picker = page.locator('.picker');

    // 挂载和展开各读取一次配置，第二次读取期间会暂时隐藏“改用”按钮。
    await picker.locator('summary').getByText('2 项配置已变更，请重新选择').waitFor();
    await Promise.all([
        page.waitForResponse('**/api/cli'),
        picker.locator('summary').click()
    ]);

    const replacement = button(picker, '改用 新入口 1.2.3');
    await replacement.nth(1).waitFor();
    assert.equal(await picker.getByRole('button', { name: /^改用 / }).count(), 2);
    const original = picker.getByRole('checkbox', { name: /原配置 v7/, checked: true });
    assert.equal(await original.count(), 2);
    const lead = picker.getByRole('checkbox', { name: /gpt-6\.3-astra · CLI 1\.2\.3/ });
    assert.equal(await lead.isChecked(), false);
    await lead.check();
    assert.equal(await replacement.count(), 1);
    await lead.uncheck();
    await replacement.first().click();
    assert.equal(await lead.isChecked(), true);
    assert.equal(await original.count(), 1);
    await replacement.click();
    assert.equal(await original.count(), 0);
    assert.equal(requests.length, 0);
    assert.deepEqual(await page.evaluate(fitsViewport), []);

    await button(page, '继续验证').click();
    await page.getByText('已拦截验证请求').waitFor();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].choices, [{ ...first, ...current }, reviewerChoice, { ...third, ...current }]);
    await page.close();
}

async function checkVerificationFailures(context, url, id) {

    const page = await context.newPage();
    const path = `/api/tasks/${id}`;
    const response = await page.request.get(new URL(path, url).href);
    const task = await response.json();
    const [passed] = task.bindings;
    const reason = '连接超时。';
    const summary = `方案设计师 · 团队入口 · local / alpha 验证失败。${reason}`;
    const longModel = 'model' + 'x'.repeat(90);

    for (const [model, message] of [['alpha', reason], ['unused', '账号未登录。'], [longModel, '服务暂不可用。']]) {
        const verification = { ...passed.verification, model, message, bPassed: false, actualModel: '' };
        task.bindings.push({ config: passed.config, verification });
        task.choices.push({ ...task.choices[0], model });
    }

    task.status = 'failed';
    task.preparation = { completed: 4, total: 4, message: summary };
    await page.route(`**${path}`, showVerificationSnapshot.bind(null, task));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url);
    const card = page.locator('.preparation');
    const list = card.getByRole('list', { name: '模型验证失败原因' });
    await list.waitFor();
    await card.getByText('已检查 4 / 4').waitFor();
    assert.deepEqual(await list.getByRole('listitem').allTextContents(), [
        `方案设计师 · 团队入口 · local / alpha ${reason}`,
        '团队入口 · local / unused 账号未登录。',
        `团队入口 · local / ${longModel} 服务暂不可用。`
    ]);
    assert.equal((await card.innerText()).split(reason).length, 2);
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    assert.equal(await button(card, '继续验证').isEnabled(), true);
    await button(card, '调整模型').click();
    await card.locator('.picker summary').click();
    await card.getByRole('checkbox', { name: reviewer }).waitFor();
    assert.equal(await card.getByRole('checkbox', { checked: true }).count(), 4);

    task.preparation.message = '验证期间配置已变更。';
    await page.reload();
    await card.getByText(task.preparation.message).waitFor();
    await list.waitFor();

    task.status = 'interrupted';
    task.preparation.message = '用户已中断模型验证。';
    await page.reload();
    await card.getByText(task.preparation.message).waitFor();
    assert.equal(await list.count(), 0);

    task.status = 'failed';
    task.bindings.length = 2;
    task.preparation = { completed: 2, total: 4, message: summary };
    await page.reload();
    await card.getByText(summary).waitFor();
    assert.equal(await list.count(), 0);
    await page.locator('.bindings summary').click();
    const rows = page.locator('.bindings li');
    assert.deepEqual(await rows.locator('.badge').allInnerTexts(), ['已验证', '未通过', '待验证', '待验证']);
    assert.deepEqual(await rows.locator('.member-badge').allInnerTexts(), ['空闲', '异常', '空闲', '空闲']);
    await page.close();
}

async function confirmDeletion(dialog) {

    await dialog.accept();
}

async function renameAfterSave(page, dialog) {

    await button(page, '切换侧栏').click();
    await button(page, 'CLI 管理').click();
    const entry = dialog.getByRole('article', { name: '团队入口' });
    await button(entry, '编辑').click();
    await dialog.getByLabel('Agent 名称 2').fill('终审员');
    await button(dialog, '保存配置').click();
    await entry.getByText('终审员').waitFor();
    await button(dialog, '关闭 CLI 管理').click();

    await page.reload();
    await verifySnapshot(page);
}

async function deleteConfig(page, dialog) {

    await button(page, '切换侧栏').click();
    await button(page, 'CLI 管理').click();
    page.once('dialog', confirmDeletion);
    const entry = dialog.getByRole('article', { name: '团队入口' });
    await button(entry, '删除').click();
    await entry.waitFor({ state: 'detached' });
    await button(dialog, '关闭 CLI 管理').click();
    await page.reload();
    await verifySnapshot(page);
}

async function prepareEditor(page, url, root, calls) {

    await page.goto(url);
    await page.getByLabel('任务名称').fill('隔离验证');
    await button(page, 'CLI 管理').click();
    const dialog = page.getByRole('dialog', { name: 'CLI 管理' });
    await checkScan(page, dialog, root);
    await configure(dialog, root);
    await verifyModel(dialog, calls);
    await button(dialog, '关闭 CLI 管理').click();

    await selectAgent(page);
    await button(page, 'CLI 管理').click();
    await renameVerifiedAgent(dialog, calls);

    await page.setViewportSize({ width: 375, height: 812 });
    assert.deepEqual(await page.evaluate(fitsViewport), []);
    await button(dialog, '关闭 CLI 管理').click();
}

async function reopen(context, url) {

    const page = await context.newPage();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url);
    await page.getByText('本地服务在线').waitFor();

    return page;
}

async function interruptFromAnotherTab(page, url, calls) {

    const other = await reopen(page.context(), url);
    const local = page.getByLabel('会话消息');
    await button(page, '调整模型').click();
    await page.locator('.picker summary').click();
    const choice = page.getByRole('checkbox', { name: reviewer });
    assert.equal(await page.getByRole('combobox', { name: '能力等级' }).inputValue(), 'xhigh');
    await choice.uncheck();
    await other.getByLabel('会话消息').fill('从另一页补充需求。');
    await button(other, '保存备注').click();
    await page.locator('.messages').getByText('从另一页补充需求。').waitFor();
    assert.equal(await choice.isChecked(), false);

    await local.fill('尚未发送的补充。');
    await button(other, '继续验证').click();
    const stop = button(page, '中断任务');
    await stop.click();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    const deadline = Date.now() + 5000;

    while (readFileSync(calls, 'utf8') !== 'alpha\nbeta\nbeta\n') {
        assert.ok(Date.now() < deadline, '第二次验证未启动');
        await delay(20);
    }

    await stop.click();
    await button(page.getByRole('dialog'), '确认中断').click();
    await other.locator('.preparation').getByText('验证已中断').waitFor();
    await page.locator('.preparation').getByText('验证已中断').waitFor();
    assert.equal(await local.inputValue(), '尚未发送的补充。');
    await local.fill('');
    await other.close();
}

async function checkCodexCatalog(page, dialog, root) {

    const cache = join(root, '.codex', 'models_cache.json');
    const old = { slug: 'gpt-6.2-astra', supported_reasoning_levels: [{ effort: 'high' }], service_tiers: [] };
    mkdirSync(dirname(cache), { recursive: true });
    const others = [{ slug: 'gpt-another' }, { slug: 'gpt-third' }];
    writeFileSync(cache, JSON.stringify({ models: [old, ...others] }));
    writeFileSync(join(root, 'codex.cmd'), shim);
    await page.setViewportSize({ width: 1200, height: 850 });
    await page.reload();
    await button(page, '新建任务').click();
    await button(page, 'CLI 管理').click();
    await button(dialog, '扫描本机').click();
    const codex = dialog.getByRole('article', { name: 'Codex' });
    await codex.getByText('本机就绪').waitFor();
    await button(dialog, '关闭 CLI 管理').click();
    const picker = page.locator('.picker');
    await picker.locator('summary').click();
    const selected = picker.getByRole('checkbox', { name: /gpt-6\.2-astra/ });
    await selected.check();
    await picker.getByLabel('能力等级').selectOption('high');
    assert.equal(await picker.getByLabel('Fast 模式').isDisabled(), true);

    const latest = { slug: 'gpt-6.3-astra' };
    const updated = { ...old, service_tiers: [{ id: 'priority' }] };
    writeFileSync(cache, JSON.stringify({ models: [latest, updated, latest] }));
    await button(page, 'CLI 管理').click();
    await button(dialog, '扫描本机').click();
    await codex.getByText('共 4 个模型').waitFor();
    await codex.getByText('OpenAI / gpt-6.3-astra').waitFor();
    await button(dialog, '关闭 CLI 管理').click();
    await picker.getByRole('checkbox', { name: /gpt-6\.3-astra/ }).waitFor();
    assert.equal(await selected.isChecked(), true);
    assert.equal(await picker.getByLabel('能力等级').inputValue(), 'high');
    assert.equal(await picker.getByLabel('Fast 模式').isEnabled(), true);
    assert.equal(await picker.getByText(/原配置 v/).count(), 0);
}

function installAntigravity(root) {

    const script = [
        "const { appendFileSync } = require('node:fs');",
        "const args = process.argv.slice(2);",
        "if (args[0] === '--version') {",
        "    console.log('Antigravity CLI 1.2.3');",
        "} else if (args[0] === '--help') {",
        "    console.log('Usage: agy --mode --model --output-format -p --conversation');",
        "    console.log('  models          List available models');",
        "} else if (args.join(' ') === 'models') {",
        "    appendFileSync(process.env.CALLS + '.models', 'models\\n');",
        "    console.log('gemini-4-neon-high\\tGemini 4 Neon (High)');",
        "    console.log('claude-opus-5-5-low\\tClaude Opus 5.5 (Low)');",
        "} else {",
        "    appendFileSync(process.env.CALLS, 'unexpected agy invocation\\n');",
        "    process.exitCode = 1;",
        "}"
    ].join('\n');

    writeFileSync(join(root, 'node_modules', 'fixture', 'agy.cjs'), script);
    writeFileSync(join(root, 'agy.cmd'), shim.replace('index.cjs', 'agy.cjs'));
}

async function checkAntigravityCatalog(page, dialog, root, calls) {

    installAntigravity(root);
    await button(page, 'CLI 管理').click();
    await button(dialog, '扫描本机').click();
    const entry = dialog.getByRole('article', { name: 'Antigravity CLI', exact: true });
    await entry.getByText('本机就绪').waitFor();
    await entry.getByText('共 2 个模型').waitFor();
    assert.equal(readFileSync(calls + '.models', 'utf8'), 'models\n');

    await button(entry, '编辑').click();
    const first = dialog.getByLabel('Agent 名称 1', { exact: true });
    assert.equal(await first.inputValue(), 'Gemini 4 Neon (High)');
    assert.equal(await dialog.getByLabel('服务商 1').inputValue(), 'Antigravity');
    assert.equal(await dialog.getByLabel('模型 1', { exact: true }).inputValue(), 'gemini-4-neon-high');
    assert.equal(await dialog.getByLabel('Agent 名称 2').inputValue(), 'Claude Opus 5.5 (Low)');
    assert.equal(await dialog.getByLabel('服务商 2').inputValue(), 'Antigravity');
    assert.equal(await dialog.getByLabel('模型 2', { exact: true }).inputValue(), 'claude-opus-5-5-low');
    await first.fill('星图设计师');
    await button(dialog, '保存配置').click();
    await entry.getByText('星图设计师').waitFor();

    await button(dialog, '扫描本机').click();
    await dialog.getByText(/本机扫描完成/).waitFor();
    assert.equal(readFileSync(calls + '.models', 'utf8'), 'models\nmodels\n');
    await entry.getByText('共 2 个模型').waitFor();
    await entry.getByText('星图设计师').waitFor();
    await button(dialog, '关闭 CLI 管理').click();

    const picker = page.locator('.picker');
    const choice = picker.getByRole('checkbox', { name: /星图设计师 · Antigravity CLI · Antigravity \/ gemini-4-neon-high/ });
    await choice.check();
    assert.equal(await choice.isChecked(), true);
    await picker.getByRole('checkbox', { name: /Claude Opus 5\.5 \(Low\).*Antigravity \/ claude-opus-5-5-low/ }).waitFor();
}

async function exercise(context, url, root, calls) {

    const writes = [];
    context.on('request', recordAutosave.bind(null, writes));
    const editor = await context.newPage();
    const start = Date.now();
    await editor.clock.install({ time: start });
    await editor.clock.pauseAt(start + 60000);
    await prepareEditor(editor, url, root, calls);
    const id = await verifyAutosave(editor, calls, writes);
    await editor.close();
    await context.clock.resume();

    const restored = await reopen(context, url);
    await submitRestoredDraft(restored, id, calls);
    await restored.close();

    const running = await reopen(context, url);
    await interruptVerification(running, id, calls);
    const history = await interruptedMessages(running, id);
    await running.close();

    const page = await reopen(context, url);
    assert.deepEqual(await interruptedMessages(page, id), history);
    await interruptFromAnotherTab(page, url, calls);
    await verifyBinding(page, id, calls);
    await checkVerificationFailures(context, url, id);
    await checkCodexReselection(context, url, id);

    const dialog = page.getByRole('dialog', { name: 'CLI 管理' });
    await renameAfterSave(page, dialog);
    await deleteConfig(page, dialog);
    await verifyConversation(page);
    assert.equal(writes.length, 3);
    await checkCodexCatalog(page, dialog, root);
    await checkAntigravityCatalog(page, dialog, root, calls);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\nbeta\nbeta\n');
}

function collectError(errors, event) {

    errors.push(event.error().message);
}

async function run() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'awb cli ui '));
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
        const context = await browser.newContext();
        context.setDefaultTimeout(8000);
        const errors = [];
        context.on('weberror', collectError.bind(null, errors));

        try {
            await checkAutomaticDsh(context, first.value, root.path);
            await exercise(context, first.value, root.path, env.CALLS);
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

await run();
console.log('CLI 浏览器验收通过，已覆盖隔离扫描、配置、选择性验证、定时自动保存、重开恢复、中断确认、继续验证和会话记录。');
