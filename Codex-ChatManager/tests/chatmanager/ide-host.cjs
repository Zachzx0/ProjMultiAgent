const assert = require('node:assert/strict');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { commands, extensions, window, workspace, version, Uri } = require('vscode');

const root = process.env.CHATMANAGER_TEST_ROOT;
const name = process.env.CHATMANAGER_TEST_WINDOW;

function report(key, message) {

  writeFileSync(join(root, `${name}-${key}`), String(message));
}

async function waitFor(signal) {

  const duration = name === 'test' ? 3600000 : 90000;
  const timeout = Date.now() + duration;

  while (!existsSync(join(root, signal))) {
    if (existsSync(join(root, 'abort'))) {
      throw new Error('测试已结束');
    }

    if (Date.now() > timeout) {
      throw new Error(`等待 ${signal} 超时`);
    }

    await delay(200);
  }
}

async function expectTab(title) {

  const deadline = Date.now() + 15000;
  let tab;

  do {
    await delay(200);
    tab = window.tabGroups.activeTabGroup.activeTab;

    if (tab && tab.label === title) {
      break;
    }
  } while (Date.now() < deadline);

  assert.ok(tab);
  assert.equal(tab.label, title);
  assert.match(tab.input.viewType, /chatmanager.workspace/);
  return tab.label;
}

async function multiRoot() {

  await waitFor('close-tab');
  await commands.executeCommand('workbench.action.closeActiveEditor');
  report('tab-closed', version);
  await waitFor('remove-root');
  assert.equal(workspace.updateWorkspaceFolders(1, 1), true);
  await delay(1000);
  assert.equal(workspace.workspaceFolders.length, 1);
  const selection = readFileSync(join(root, 'selection'), 'utf8');
  await commands.executeCommand('chatmanager.open', workspace.workspaceFolders[0].uri, selection);
  report('single', await expectTab('ChatManager · Demo · 跨端同步成功'));
  await waitForChoice();
}

async function waitForChoice() {

  while (!existsSync(join(root, 'multi-finish'))) {
    if (existsSync(join(root, 'abort'))) {
      break;
    }

    if (existsSync(join(root, 'choose-shared'))) {
      await checkProjectChoice();
      break;
    }

    await delay(200);
  }
}

async function checkProjectChoice() {

  const folder = { uri: Uri.file(readFileSync(join(root, 'shared-path'), 'utf8')), name: '共享' };
  assert.ok(workspace.updateWorkspaceFolders(1, 0, folder));
  await delay(1500);
  await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  await commands.executeCommand('chatmanager.open', folder.uri);
  await expectTab('ChatManager · A-Shared');
  assert.ok(workspace.updateWorkspaceFolders(1, 1));
  await delay(1000);
  assert.ok(workspace.updateWorkspaceFolders(1, 0, folder));
  await delay(1000);
  await commands.executeCommand('chatmanager.open', folder.uri);

  report('chosen', await expectTab('ChatManager · A-Shared'));
}

async function run() {

  const extension = extensions.getExtension('chatmanager-local.chatmanager');
  assert.ok(extension, 'ChatManager development host');
  assert.ok(workspace.isTrusted);
  assert.equal(workspace.workspaceFolders.length, name === 'multi' ? 2 : 1);
  await extension.activate();
  await commands.executeCommand('workbench.view.extension.chatmanager');
  await delay(1000);
  await commands.executeCommand('chatmanager.open', workspace.workspaceFolders[0].uri);

  const title = await expectTab('ChatManager · Demo');
  report('ready', JSON.stringify({ version, title, folders: workspace.workspaceFolders.length }));

  if (name !== 'test') {
    await observeSelection();
  }

  await waitFor(`${name}-finish`);
}

async function observeSelection() {

  await waitFor('check-revision');
  const selection = readFileSync(join(root, 'selection'), 'utf8');
  await commands.executeCommand('chatmanager.open', workspace.workspaceFolders[0].uri, selection);

  if (name === 'reopen') {
    report('rendered', await expectTab('ChatManager · Demo · 执行 · 重开验证 v1'));
  } else {
    report('selected', await expectTab('ChatManager · Demo · 需求讨论'));
    report('rendered', await expectTab('ChatManager · Demo · 跨端同步成功'));

    if (name === 'multi') {
      await multiRoot();
    }
  }
}

module.exports = { run };
