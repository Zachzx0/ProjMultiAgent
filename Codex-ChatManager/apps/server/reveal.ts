import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { Store, HubFailure } from '../../packages/database/store';
import { verifyDirectory } from './execution';

export async function reveal(store: Store, raw: unknown) {

  const input = z.strictObject({ id: z.string(), action: z.enum(['project', 'reveal']) }).parse(raw);
  store.requireSession(input.id);
  const { cwd, path } = store.get<{ cwd: string; path: string }>('SELECT cwd,path FROM sessions WHERE id=?', input.id);
  const bFile = input.action === 'reveal';

  if (bFile) {
    if (!store.get('SELECT 1 FROM sync_cursors WHERE path=? AND id=?', path, input.id)) {
      throw new HubFailure('记录文件已移动，请重新同步');
    }
  }

  const location = bFile ? dirname(path) : cwd;
  verifyDirectory(location);
  let binary = 'xdg-open';
  let args = [resolve(location)];

  if (process.platform === 'win32') {
    binary = 'explorer.exe';

    if (bFile) {
      args = ['/select,', resolve(path)];
    }
  } else if (process.platform === 'darwin') {
    binary = 'open';

    if (bFile) {
      args = ['-R', resolve(path)];
    }
  }

  const child = spawn(binary, args, { windowsHide: true, stdio: 'ignore', shell: false });
  await once(child, 'spawn');
  child.unref();
  return { opened: true };
}
