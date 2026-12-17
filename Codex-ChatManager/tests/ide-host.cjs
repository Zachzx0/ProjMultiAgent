const { existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { workspace, extensions, window, commands, Uri, Selection, WorkspaceEdit, Position } = require('vscode');

async function run() {

  const directory = process.env.HUB_FIXTURE;
  const name = process.env.HUB_WINDOW;
  const file = join(directory, 'Shared', 'GuideController.ts');
  const plugin = extensions.getExtension('codex-hub-local.codex-hub-bridge');

  if (!plugin) {
    throw new Error('no development extension');
  }

  await plugin.activate();
  const available = await commands.getCommands(true);

  if (!available.includes('codexHubBridge.open')) {
    throw new Error('缺少独立窗口命令');
  }

  if (!workspace.isTrusted) {
    throw new Error('workspace not trusted');
  }

  const document = await workspace.openTextDocument(Uri.file(file));
  const editor = await window.showTextDocument(document);
  const edit = new WorkspaceEdit();
  const text = 'unpublished-' + name;
  edit.insert(document.uri, new Position(1, 0), text);

  if (!await workspace.applyEdit(edit)) {
    throw new Error('edit rejected');
  }

  editor.selection = new Selection(1, 0, 1, text.length);
  writeFileSync(join(directory, name + '-ready'), 'ready');
  const until = Date.now() + 60000;

  while (!existsSync(join(directory, 'finished'))) {
    if (Date.now() > until) {
      break;
    }

    await delay(150);
  }

  const undo = new WorkspaceEdit();
  undo.replace(document.uri, document.lineAt(1).range, '');
  await workspace.applyEdit(undo);

  if (document.getText() === 'first line\n') {
    await document.save();
  }
}

module.exports = { run };
