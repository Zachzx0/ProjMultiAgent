import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { resolve, join, basename, dirname } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { dataRoot } from '../../packages/protocol/location';
import { canonical } from '../../packages/session-reader/paths';

export interface Options {
  home: string;

  directory: string;

  dbFile: string;

  binary: string;

  source: string;

  bDemo: boolean;
}

export function profileDirectory(override: string, runtime: string, user: string) {

  let home = join(user, '.codex');

  if (override) {
    home = resolve(override);
  } else {
    const plugin = dirname(dirname(runtime));
    const cache = dirname(dirname(plugin));
    const collection = dirname(cache);

    if (basename(runtime) === 'runtime') {
      if (basename(plugin) === 'codex-hub') {
        if (basename(cache) === 'cache') {
          if (basename(collection) === 'plugins') {
            home = dirname(collection);
          }
        }
      }
    }
  }

  return resolve(home);
}

export function options(bDemo: boolean): Options {

  let home = profileDirectory(process.env.CODEX_HOME ?? '', __dirname, homedir());
  let directory = dataRoot();
  let binary = process.env.HUB_CODEX_BIN || (process.platform === 'win32' ? 'codex.exe' : 'codex');

  if (bDemo) {
    directory = mkdtempSync(join(tmpdir(), 'codex-hub-demo-'));
    home = join(directory, 'samples');
    binary = '';
  } else if (process.env.HUB_FILES_ONLY === '1') {
    binary = '';
  }

  const source = createHash('sha256').update(canonical(home)).digest('hex').slice(0, 24);
  const dbFile = join(directory, source, 'hub.sqlite');
  return { home, directory, dbFile, source, binary, bDemo };
}
