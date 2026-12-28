const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { commands, extensions, window } = require('vscode');

async function selectProject() {

  const activation = extensions.getExtension('chatmanager-local.chatmanager').activate();
  const stage = process.env.CHATMANAGER_SELECTION_STAGE;

  if (stage === 'choose') {
    await delay(2000);
    await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  }

  await activation;

  if (stage === 'choose') {
    const switching = commands.executeCommand('chatmanager.switchProject');
    await delay(1000);
    await commands.executeCommand('workbench.action.quickOpenSelectNext');
    await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await switching;
  }

  await commands.executeCommand('chatmanager.open');
  await delay(1800);
  const tab = window.tabGroups.activeTabGroup.activeTab;
  writeFileSync(join(process.env.CHATMANAGER_TEST_ROOT, stage), tab.label);
}

async function activate() {

  try {
    await selectProject();
  } finally {
    await commands.executeCommand('workbench.action.closeWindow');
  }
}

module.exports = { activate };
