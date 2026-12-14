import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { checkAdvanced } from './advanced.mjs';
import { checkScroll } from './scroll.mjs';
import { checkRecovery } from './recovery.mjs';
import { checkDraftConflict, checkMemberRefresh, checkService, checkWorkspace } from './workspace.mjs';

const root = 'http://127.0.0.1:32740/';
const client = readFileSync('dist/client.js', 'utf8');
const fixture = await build({
    entryPoints: ['tests/desktop.jsx'], platform: 'browser', bundle: true, write: false,
    define: { 'process.env.NODE_ENV': '"production"' }
});
const model = { provider: 'mock', model: 'test' };
const config = {
    id: 'unit', revision: 1, format: 'json', template: 'custom', name: 'Test',
    models: [model], executable: 'test', runArgs: [], resumeArgs: [], versionArgs: [], helpArgs: []
};
const entry = {
    config, check: { bReady: true, version: '1.0.0' },
    verifications: [{ ...model, actualModel: model.model, bPassed: true }]
};

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; font-family: 'Segoe UI', sans-serif; --dsw-alias-label-primary:#17212b;
 --dsw-alias-label-secondary:#586673; --dsw-alias-label-tertiary:#737f89; --dsw-alias-border-l2:#dce2e8;
 --dsw-alias-border-l1:#e6ebf0; --dsw-alias-border-l3:#c8d0d8; --dsw-alias-bg-base:white;
 --dsw-alias-bg-layer-1:#f6f8fa; --dsw-alias-bg-layer-2:#edf1f4; --dsw-alias-state-business-primary:#2357ae;
 --dsw-alias-label-on-color:white; --dsw-alias-state-error-primary:#bd2526;
 --dsw-alias-state-success-primary:#04765b; --dsw-alias-interactive-bg-hover:#e7eef5;
 --dsw-alias-bg-mask-1:#14263c4a; --dsw-alias-button-primary-fill:#17212b;
 --dsw-alias-label-primary-inverted:white; --dsw-alias-state-warn-primary:#ad6901; }
 #fixture { height:100vh;display:flex; }
 </style></head><body><div id="fixture"></div></body></html>`;

async function respond(route) {

    const req = route.request();
    let json = {};

    if (req.url() === root) {
        await route.fulfill({ body: html, contentType: 'text/html' });
    } else if (req.url() === root + 'api/agent-workbench') {
        const cmd = req.postDataJSON();

        if (cmd.action === 'watch') {
            await delay(1000);
            json = { epoch: 'mock', revision: 0, preview: 0 };
        } else if (cmd.action === 'links') {
            json = { selected: '', ids: [] };
        } else if (cmd.action === 'location') {
            json = { root: 'C:/example', bConfigured: false };
        } else if (cmd.path === '/api/tasks') {
            json = [];
        } else if (cmd.path === '/api/cli') {
            json = { entries: [entry], templates: [], bSupportsTaskOptions: true };
        } else if (cmd.path === '/api/settings') {
            json = { planReviewLimit: 3, codeReviewLimit: 3 };
        } else if (cmd.path === '/api/health') {
            json = { version: 1 };
        } else {
            throw new Error('Unexpected request ' + cmd.path);
        }

        await route.fulfill({ json });
    } else {
        await route.abort();
    }
}

function checkSurface() {

    return window.fixture.inspect();
}

function checkLifecycle() {

    return window.fixture.lifecycle();
}

function openConversation() {

    window.fixture.show('conversation.view', 'session-demo', 'en');
}

function showSettings() {

    window.fixture.show('plugins.bundle.config');
}

async function checkLayout(page) {

    const icon = readFileSync('icon.svg').toString('base64');
    await page.evaluate(checkIcon, icon);
    assert.deepEqual(await page.evaluate(checkSurface), []);
    await page.screenshot({ path: '.test-data/main.png' });
    await page.setViewportSize({ width: 420, height: 784 });
    await page.evaluate(openConversation);
    await page.getByLabel('Task title').waitFor();
    await page.getByRole('button', { name: 'Link existing task' }).waitFor();
    await page.getByRole('button', { name: 'Restart local service' }).waitFor();
    assert.deepEqual(await page.evaluate(checkSurface), []);
    await page.screenshot({ path: '.test-data/mobile.png' });
    await page.evaluate(showSettings);
    await page.getByLabel('工作台安装目录').waitFor();
    const slots = await page.evaluate(checkLifecycle);
    assert.equal(slots.length, 6);
    await page.getByLabel('任务标题').waitFor();
}

async function checkIcon(icon) {

    const image = new Image();
    image.src = 'data:image/svg+xml;base64,' + icon;
    await image.decode();
}

async function run(browser, check) {

    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    const errors = [];
    page.setDefaultTimeout(10500);
    page.on('pageerror', errors.push.bind(errors));
    await page.route('**/*', respond);

    try {
        await page.goto(root);
        await page.addScriptTag({ content: fixture.outputFiles[0].text });
        await page.addScriptTag({ content: client });
        await page.getByLabel('任务标题').waitFor();
        await check(page);
        assert.deepEqual(errors, []);
        console.log('PASS', check.name);
    } catch (error) {
        await page.screenshot({ path: '.test-data/' + check.name + '-failure.png' });
        console.error(errors, await page.locator('body').innerText());
        throw error;
    } finally {
        await page.close();
    }
}

const paths = [
    process.env.WORKBENCH_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    chromium.executablePath()
];
const executablePath = paths.filter(Boolean).find(existsSync);
assert.ok(executablePath, 'Set WORKBENCH_BROWSER to Chrome or Edge.');
mkdirSync('.test-data', { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });

try {
    await run(browser, checkLayout);
    await run(browser, checkService);
    await run(browser, checkWorkspace);
    await run(browser, checkDraftConflict);
    await run(browser, checkMemberRefresh);
    await run(browser, checkScroll);
    await run(browser, checkRecovery);
    await run(browser, checkAdvanced);
} finally {
    await browser.close();
}
