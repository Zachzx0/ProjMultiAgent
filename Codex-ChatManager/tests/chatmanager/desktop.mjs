import { strict as assert } from 'node:assert';
import { action, fixture, openView, panel, runtime } from './fixture.mjs';
import { connectNative } from './native.mjs';

const { root, home, alpha, Channel } = await fixture();
const bDefault = process.argv.includes('--default');
const client = await connectNative(root, alpha, home, undefined, bDefault);

async function verifyThread(editor) {

  const invalid = await client.callTool({ name: 'open_chatmanager', arguments: { op: 'grant', path: alpha } });
  assert.equal(invalid.isError, true);
  const view = await openView(client);
  const run = panel.bind(null, client, view);
  const list = await run({ op: 'catalog' });

  if (bDefault) {
    const probe = await editor.request({ op: 'catalog' });
    assert.equal(list.instance, probe.instance);
    console.log('PASS default data location · same process', probe.pid, probe.instance);
  } else {
    await verifyReceipt(editor, list, run);
  }

  await run({ op: 'close' });
}

async function verifyReceipt(editor, list, run) {

  const registered = await editor.request({ op: 'workspace', path: alpha });
  assert.equal(list.instance, registered.instance, '桌面进程未使用隔离数据目录');
  const attached = await run({ op: 'grant', path: alpha });
  assert.equal(attached.current.project.id, registered.current.project.id);
  const binding = attached.current.binding;
  const { receipt: topic } = await run(action(binding, 'create', { text: '桌面内嵌验证' }));
  const ask = await editor.request(action(registered.current.binding, 'review', { topic }));
  const approve = action(binding, 'decide', { target: ask.receipt, result: 'confirm', topic });
  const approved = await run(approve);
  const final = await editor.request({ op: 'read', binding: registered.current.binding });
  assert.equal(final.current.entries.at(-1).id, approved.receipt);
  assert.equal(final.current.revision, 3);
  console.log('PASS desktop runtime, PID', final.pid, 'instance', final.instance, 'receipt', approved.receipt);
}

const editor = await Channel.open(bDefault ? 'Codex' : 'VS Code', runtime, process.execPath);

try {
  await verifyThread(editor);
} finally {
  editor.close();
  await client.close();
}
