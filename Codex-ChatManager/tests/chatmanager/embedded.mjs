import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { openBrowser } from '../edge.mjs';
import { resource } from './fixture.mjs';
import { connectNative } from './native.mjs';
import { editorBinary } from './editor-bin.mjs';

function watchError(error) {

  console.error('测试面板发生异常', error.message.slice(0, 250));
}

async function mount(route) {

  await route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<body style="margin:0"><iframe id="panel" sandbox="allow-scripts" style="width:100%;height:100vh;border:0"></iframe></body>',
  });
}

export function button(owner, name) {

  return owner.getByRole('button', { name, exact: true });
}

export async function commit(frame, name) {

  const dialog = frame.getByRole('dialog');
  await button(dialog, name).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10000 });
}

async function editorReady(root, profile, child) {

  const address = join(profile, 'DevToolsActivePort');
  const ready = join(root, 'test-ready');
  const end = Date.now() + 45000;

  while (!existsSync(address) || !existsSync(ready)) {
    if (child.exitCode !== null) {
      throw new Error('隔离测试窗口意外退出 ' + child.exitCode);
    }

    if (Date.now() > end) {
      throw new Error('隔离 VS Code 未完成启动。');
    }

    await delay(200);
  }

  const [port, id] = (await readFile(address, 'utf8')).trim().split(/\r?\n/);
  assert.match(port, /^\d+$/);
  assert.match(id, /^\/devtools\/browser\/[a-f0-9-]+$/i);
  console.log('VS Code', await readFile(ready, 'utf8'));
  return chromium.connectOverCDP('ws://127.0.0.1:' + port + id);
}

async function editorFrame(browser) {

  let found;
  const end = Date.now() + 26000;

  do {
    for (const page of browser.contexts()[0].pages()) {
      for (const frame of page.frames()) {
        if (await frame.locator('.cm-studio').count()) {
          page.setDefaultTimeout(12000);
          found = frame;
          break;
        }
      }
    }

    if (found) {
      break;
    }

    await delay(180);
  } while (Date.now() < end);

  assert.ok(found, '未找到 VS Code 内嵌会话');
  return found;
}

export class EditorTest {
  child;

  browser;

  root;

  frame;

  page;

  async open({ root, alpha }) {

    this.root = root;
    const profile = join(root, 'code-profile');
    await mkdir(join(profile, 'User'), { recursive: true });
    await writeFile(join(profile, 'User/settings.json'), JSON.stringify({
      'workbench.startupEditor': 'none', 'workbench.tips.enabled': false,
      'window.restoreWindows': 'none', 'workbench.colorTheme': 'Default Dark Modern',
      'telemetry.telemetryLevel': 'off', 'workbench.secondarySideBar.defaultVisibility': 'hidden',
    }));

    const bin = editorBinary();
    const args = [
      '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-updates',
      '--disable-workspace-trust', '--user-data-dir=' + profile, '--extensions-dir=' + join(root, 'extensions'),
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--extensionDevelopmentPath=' + resolve('apps/chatmanager/vscode'),
      '--extensionTestsPath=' + resolve('tests/chatmanager/ide-host.cjs'), alpha,
    ];
    this.child = spawn(bin, args, {
      windowsHide: true, stdio: 'ignore',
      env: { ...process.env, CHATMANAGER_TEST_WINDOW: 'test', CHATMANAGER_TEST_ROOT: root },
    });
    this.child.once('error', watchError);
    this.browser = await editorReady(root, profile, this.child);
    this.frame = await editorFrame(this.browser);
    this.page = this.frame.page();
  }

  async close() {

    if (this.browser) {
      await this.browser.close();
    }

    if (this.child) {
      await writeFile(join(this.root, 'test-finish'), '1');
      const end = Date.now() + 18000;

      while (this.child.exitCode === null) {
        if (Date.now() >= end) {
          throw new Error('隔离 VS Code 尚未正常退出。');
        }

        await delay(200);
      }

      assert.equal(this.child.exitCode, 0);
    }
  }
}

export class PanelTest {
  client;

  browser;

  page;

  frame;

  async open({ root, alpha, home }, bGranted = false) {

    this.client = await connectNative(root, alpha, home);
    const bundle = await build({
      entryPoints: ['tests/chatmanager/app-bridge.mjs'], bundle: true, write: false, format: 'iife',
    });
    this.browser = await openBrowser();
    const page = await this.browser.newPage({ viewport: { width: 1300, height: 925 } });
    this.page = page;
    page.setDefaultTimeout(12000);
    page.on('pageerror', watchError);
    await page.exposeFunction('forwardToDesktop', this.client.callTool.bind(this.client));
    await page.exposeFunction('chatmanagerHtml', resource.bind(null, this.client));
    await page.route('https://chatmanager.localhost/**', mount);
    await page.goto('https://chatmanager.localhost/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const frame = page.frameLocator('#panel');
    await frame.locator('.project').first().click();

    if (bGranted) {
      await frame.locator('.cm-studio').waitFor();
    } else {
      await commit(frame, '授权并连接');
    }

    this.frame = frame;
  }

  async close() {

    if (this.browser) {
      await this.browser.close();
    }

    if (this.client) {
      await this.client.close();
    }
  }
}
