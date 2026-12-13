import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

const main = resolve(import.meta.dirname, '../dist/server/main.js');
const shim = '"%_prog%" "%dp0%\\node_modules\\fixture\\index.cjs" %*';
const fixture = [
    "const { appendFileSync, readFileSync } = require('node:fs');",
    "const args = process.argv.slice(2);",
    "if (args[0] === '--version') {",
    "    console.log('fixture 1.2.3');",
    "} else if (args[0] === '--help') {",
    "    console.log('usage: run --model --print --output-format --tools --resume');",
    "} else {",
    "    const prompt = readFileSync(0, 'utf8').trim();",
    "    const token = /[0-9a-f-]{36}$/.exec(prompt);",
    "    const model = args[args.indexOf('--model') + 1];",
    "    appendFileSync(process.env.CALLS, model + '\\n');",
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

    for (const item of document.querySelectorAll('html, dialog, .cli-body, .sheet')) {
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

async function selectAgent(page) {

    assert.equal(await page.getByLabel('任务名称').inputValue(), '隔离验证');
    await page.getByLabel('需求内容').fill('此任务正文不会交给模型。');
    await page.getByText(/关联 CLI 模型/).click();
    await page.getByRole('checkbox', { name: /方案审核员 · 测试入口 · local \/ beta/ }).check();
}

async function saveBinding(page, calls) {

    await button(page, '关闭侧栏').click();
    await page.getByRole('checkbox', { name: /方案设计师 · 团队入口 · local \/ alpha.*已验证/ }).waitFor();
    const selected = page.getByRole('checkbox', { name: /方案审核员 · 团队入口 · local \/ beta/ });
    assert.equal(await selected.isChecked(), true);
    await button(page, '保存草稿').click();

    await page.getByRole('heading', { name: '创建时的 CLI 配置' }).waitFor();
    await page.locator('.bindings').getByText('已验证').waitFor();
    await page.locator('.bindings').getByText('方案审核员 · 团队入口 · local / beta').waitFor();
    assert.equal(await page.locator('.bindings li').count(), 1);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\n');
    assert.deepEqual(await page.evaluate(fitsViewport), []);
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
    await page.locator('.bindings').getByText('方案审核员 · 团队入口 · local / beta').waitFor();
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
    await page.locator('.bindings').getByText('方案审核员 · 团队入口 · local / beta').waitFor();
}

async function exercise(page, url, root, calls) {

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

    await saveBinding(page, calls);
    await renameAfterSave(page, dialog);
    await deleteConfig(page, dialog);
    assert.equal(readFileSync(calls, 'utf8'), 'alpha\nbeta\n');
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
        const page = await browser.newPage();
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', errors.push.bind(errors));

        try {
            await exercise(page, first.value, root.path, env.CALLS);
        } catch (error) {
            console.error(await page.locator('body').innerText(), errors);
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
console.log('CLI 浏览器验收通过，已隔离扫描、配置、检查、选择性验证及任务快照。');
