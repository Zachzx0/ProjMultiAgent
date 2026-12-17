import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

export async function archive(root, output, bridge = '') {

  const entries = {};
  const files = await readdir(root, { recursive: true, withFileTypes: true });

  for (const file of files) {
    if (file.isFile()) {
      const fullPath = join(file.parentPath, file.name);
      const path = relative(root, fullPath).split(sep).join('/');

      if (/^codex-hub-bridge-.*\.vsix$/.test(path)) {
        if (path !== bridge) {
          continue;
        }
      }

      entries[path] = await readFile(fullPath);
    }
  }

  await writeFile(output, zipSync(entries));
}
