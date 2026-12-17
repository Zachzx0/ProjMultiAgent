import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { launch, shutdown, api } from './service.mjs';
import { openBrowser } from './edge.mjs';

await mkdir('.sandbox', { recursive: true });
const temp = await mkdtemp(resolve('.sandbox/ide-'));
const bin = process.env.VSCODE_BIN || 'C:/Application/Microsoft VS Code/Code.exe';
const data = join(temp, 'hub-data');
const shared = join(temp, 'Shared');
const file = join(shared, 'GuideController.ts');
const home = join(temp, 'home');
const env = { CODEX_HOME: home, CODEX_HUB_DATA: data, HUB_FILES_ONLY: '1' };
await mkdir(shared);
await mkdir(home);
await mkdir(join(home, 'sessions'));
const header = { type: 'session_meta', payload: { id: 'shared', cwd: shared, originator: 'codex_vscode', source: 'vscode' } };
const entry = { type: 'event_msg', payload: { type: 'user_message', message: '跨窗口验证' }, timestamp: new Date().toISOString() };
await writeFile(join(home, 'sessions/rollout-test.jsonl'), JSON.stringify(header) + '\n' + JSON.stringify(entry) + '\n');
await writeFile(file, 'first line\n');
const service = await launch(false, env);
const processes = [];

async function start(name) {

  const path = join(temp, name);
  const project = join(temp, name + '.code-workspace');
  await mkdir(path);
  await writeFile(project, JSON.stringify({ folders: [{ path }, { path: shared }] }));
  const child = spawn(bin, [
    '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-extensions',
    '--disable-workspace-trust',
    '--user-data-dir=' + join(temp, 'data-' + name), '--extensions-dir=' + join(temp, 'extensions-' + name),
    '--extensionDevelopmentPath=' + resolve('apps/vscode-bridge'),
    '--extensionTestsPath=' + resolve('tests/ide-host.cjs'), project,
  ], {
    windowsHide: true, env: { ...process.env, ...env, HUB_FIXTURE: temp, HUB_WINDOW: name }, stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', report);
  child.stderr.on('data', report);
  processes.push(once(child, 'exit'));
}

function report(bytes) {

  const line = bytes.toString();

  if (/rejected|not trusted|failed|Error:|development extension/.test(line)) {
    console.log(line.slice(-330));
  }
}

async function call(name, args = {}) {

  const response = await api(service.url, name, args);
  const data = await response.json();
  assert.equal(response.status, 200, name + ' ' + JSON.stringify(data));
  return data;
}

async function verifyPicker(windows) {

  const browser = await openBrowser();

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(service.url);
    const picker = page.getByLabel('选择 VS Code 窗口');

    for (const target of windows) {
      await picker.selectOption(target.id);
      assert.equal(await page.locator('.editor-source').count(), 0);
      await page.getByRole('button', { name: '引用选区' }).click();
      const name = target.label.includes('Client') ? 'Client' : 'Server';
      await page.locator('.editor-source pre').getByText('unpublished-' + name).waitFor();
      assert.match(await page.locator('.editor-source').innerText(), /未保存/);
    }

    await page.screenshot({ path: '.sandbox/bridge.png' });
  } finally {
    await browser.close();
  }
}

try {
  await Promise.all([start('Client'), start('Server')]);
  const deadline = Date.now() + 45000;
  let windows = [];

  do {
    windows = (await call('local_windows')).windows;

    if (windows.length === 2) {
      if (existsSync(join(temp, 'Client-ready'))) {
        if (existsSync(join(temp, 'Server-ready'))) {
          break;
        }
      }
    }

    await delay(300);
  } while (Date.now() < deadline);

  assert.equal(windows.length, 2, 'two extension hosts');
  await verifyPicker(windows);
  const selected = [];

  for (const target of windows) {
    const windowId = target.id;
    const result = await call('local_reference', { action: 'selection', windowId });
    const full = await call('local_reference', { action: 'file', windowId });
    assert.equal(result.bDirty, true);
    assert.equal(result.first, 2);
    assert.equal(result.last, 2);
    assert.equal(result.file.toLowerCase(), file.toLowerCase());
    assert.equal(full.text, 'first line\n' + result.text);
    assert.ok(target.label.includes(result.text.replace('unpublished-', '')));
    selected.push(result.text);
    await call('local_reference', { action: 'jump', windowId, file: result.file, line: result.first });
    const outside = await api(service.url, 'local_reference', { action: 'jump', windowId, file: join(temp, 'bad.txt'), line: 1 });
    assert.equal(outside.status, 400);
  }

  assert.deepEqual(selected.sort(), ['unpublished-Client', 'unpublished-Server']);
  assert.equal(await readFile(file, 'utf8'), 'first line\n');
  const catalog = await call('list_projects');
  assert.equal(catalog.workspaces.length, 2);
  const input = { id: 'shared', phase: 'Planning', expectedVersion: 0, requestId: 'step-one' };
  await call('set_session_status', input);

  for (const group of catalog.workspaces) {
    const list = await call('list_sessions', { facets: { workspace: [group.name] } });
    assert.equal(list.total, 1);
    assert.equal(list.sessions[0].phase, 'Planning');
  }

  console.log('Two VS Code extension hosts · Shared · different unsaved selections · file, range and jump passed');
} finally {
  await writeFile(join(temp, 'finished'), 'done');
  await shutdown(service.child);
  console.log('VS Code test exit', await Promise.all(processes));
}
