import { strict as assert } from 'node:assert';
import { mkdir } from 'node:fs/promises';
import { openBrowser } from './edge.mjs';
import { launch, shutdown } from './service.mjs';
import { checkTheme } from './theme-checks.mjs';

function button(page, name) {

  return page.getByRole('button', { name, exact: true });
}

function background(element) {

  return getComputedStyle(element).backgroundColor;
}

async function withCode(route) {

  const request = route.request().postDataJSON();

  if (request.name === 'hub_detail') {
    const response = await route.fetch();
    const detail = await response.json();

    if (detail.session.id === 'example-0') {
      detail.messages[1].text += '\n\n~~~ts\n// 核对共享目录\nconst scope = "Shared";\nconsole.log(scope, 42);\n~~~';
    }

    await route.fulfill({ response, json: detail });
  } else {
    await route.continue();
  }
}

async function checkPanels(page, mode) {

  await checkTheme(page, mode);
  await checkTheme(page, mode, ['.code .hljs', '.hljs-comment', '.hljs-keyword', '.hljs-string', '.hljs-number']);
  await page.locator('.tool-group > details > summary').click();
  await page.locator('.tool-group .tool summary').first().click();
  await checkTheme(page, mode, ['.tool pre']);
  await page.mouse.move(2, 2);
  await page.screenshot({ path: '.sandbox/codex-hub-' + mode + '.png' });
  await page.locator('.tool-group > details > summary').click();

  await button(page, '会话操作').click();
  await checkTheme(page, mode, ['.menu button', '.menu-note']);
  await button(page, '关闭菜单').click({ position: { x: 3, y: 3 } });
  await button(page, '筛选条件').click();
  await checkTheme(page, mode, ['.dialog h2', '.chips button', '.dialog footer .primary', '.dates input']);
  await button(page, '关闭').click();
  await button(page, '设置与同步').click();
  await checkTheme(page, mode, [
    '.dialog h2', '.dialog .help', '.dialog h3', '.dialog .field input',
    '.tabs button', '.dialog textarea', '.appearance select',
  ]);
  const selectedTab = await page.locator('.tabs [aria-pressed="true"]').evaluate(background);
  const selectedRow = await page.locator('.selected .session-body').evaluate(background);
  assert.equal(selectedTab, selectedRow, '选中的设置页签与会话应使用同一底色');
  assert.notEqual(selectedTab, 'rgba(0, 0, 0, 0)');
  await page.screenshot({ path: '.sandbox/codex-hub-settings-' + mode + '.png' });
  await button(page, '关闭').click();
}

async function appearance(url) {

  const browser = await openBrowser();
  const page = await browser.newPage({
    colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1480, height: 1100 }, deviceScaleFactor: 1.25,
  });
  page.setDefaultTimeout(12000);

  try {
    await page.route('**/api', withCode);
    await page.goto(url);
    await page.locator('.hljs-number').waitFor();
    await checkPanels(page, 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await checkPanels(page, 'light');

    const draft = page.getByLabel('会话草稿');
    await draft.click();
    await page.keyboard.insertText('切换主题仍保留草稿');
    await button(page, '设置与同步').click();
    await page.getByLabel('外观').selectOption('dark');
    await checkTheme(page, 'dark', ['.appearance select', '.compose .cm-line', '.identity h2']);
    assert.ok((await draft.innerText()).includes('切换主题仍保留草稿'));
    await button(page, '关闭').click();
    await page.reload();
    await page.locator('.identity h2').waitFor();
    await checkTheme(page, 'dark', ['.identity h2', '.sidebar footer']);
    await button(page, '设置与同步').click();
    await page.getByLabel('外观').selectOption('auto');
    await checkTheme(page, 'light', ['.appearance select']);
    await button(page, '关闭').click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByLabel('搜索会话、消息或文件').fill('共享目录');
    await page.locator('.log .match mark').waitFor();
    await checkTheme(page, 'dark', ['.sidebar mark', '.log mark']);
    await page.setViewportSize({ width: 390, height: 800 });
    await checkTheme(page, 'dark', ['.search input', '.selected .row-name strong']);
    await page.locator('.session-body').first().click();
    await button(page, '返回会话列表').waitFor();
    await checkTheme(page, 'dark', ['.identity h2', '.log .markdown', '.compose .cm-content']);
    await page.screenshot({ path: '.sandbox/codex-hub-compact-dark.png' });
  } catch (error) {
    await page.screenshot({ path: '.sandbox/theme-failure.png' });
    throw error;
  } finally {
    await browser.close();
  }
}

await mkdir('.sandbox', { recursive: true });
const { child, url } = await launch();

try {
  await appearance(url);
} finally {
  await shutdown(child);
}
