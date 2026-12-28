import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { editorBinary } from './editor-bin.mjs';
import { fixture, runtime } from './fixture.mjs';

const { root, alpha, Channel } = await fixture();
const extensions = join(root, 'extensions');
const profile = join(root, 'profile');

async function prepareHost() {

  const harness = join(extensions, 'test.selection-1.0.0');
  await mkdir(harness, { recursive: true });
  await mkdir(join(profile, 'User'), { recursive: true });
  await writeFile(join(profile, 'User/settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none', 'window.restoreWindows': 'none', 'telemetry.telemetryLevel': 'off',
  }));
  await copyFile('tests/chatmanager/selection-host.cjs', join(harness, 'host.cjs'));
  await writeFile(join(harness, 'package.json'), JSON.stringify({
    name: 'selection', publisher: 'test', version: '1.0.0', main: './host.cjs',
    engines: { vscode: '^1.110.0' }, activationEvents: ['onStartupFinished'],
  }));

  for (const name of ['Alpha', 'Beta']) {
    const channel = await Channel.open('Codex', runtime, process.execPath);
    await channel.request({ op: 'createProject', name, path: alpha, bNewFolder: false });
    channel.close();
  }
}

async function verifyStage(stage) {

  const child = spawn(editorBinary(), [
    '--new-window', '--disable-updates', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust',
    '--user-data-dir=' + profile, '--extensions-dir=' + extensions,
    '--extensionDevelopmentPath=' + resolve('apps/chatmanager/vscode'), alpha,
  ], {
    windowsHide: true, stdio: 'ignore',
    env: { ...process.env, CHATMANAGER_SELECTION_STAGE: stage, CHATMANAGER_TEST_ROOT: root },
  });
  const deadline = Date.now() + 45000;

  while (child.exitCode === null) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('隔离窗口超时 ' + stage);
    }

    await delay(200);
  }

  const title = await readFile(join(root, stage), 'utf8');
  assert.equal(title, 'ChatManager · Beta');
  console.log('PASS', stage, title);
}

await prepareHost();
await verifyStage('choose');
await verifyStage('restore');
