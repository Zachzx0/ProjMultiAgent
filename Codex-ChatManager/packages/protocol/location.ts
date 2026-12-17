import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function dataRoot() {

  let base = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');

  if (process.platform === 'win32') {
    base = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  } else if (process.platform === 'darwin') {
    base = join(homedir(), 'Library', 'Application Support');
  }

  return resolve(process.env.CODEX_HUB_DATA || join(base, 'CodexHub'));
}
