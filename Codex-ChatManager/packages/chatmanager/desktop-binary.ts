import { lstatSync, readdirSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, normalize } from 'node:path';

function installedPrograms(directory: string) {

  const programs = new Map<string, number>();

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    if (!/^[a-f0-9]{16}$/iu.test(entry.name)) {
      continue;
    }

    const path = join(directory, entry.name, 'codex.exe');
    const file = lstatSync(path, { throwIfNoEntry: false });

    if (file) {
      if (file.isFile()) {
        programs.set(path, file.mtimeMs);
      }
    }
  }

  return programs;
}

// 桌面版升级会留下空的版本目录。仅在已知安装位置内使用 PATH 排序。
export function desktopBinary(local = process.env.LOCALAPPDATA ?? '', search = process.env.PATH ?? '') {

  let selected = '';

  if (isAbsolute(local)) {
    const directory = join(local, 'OpenAI', 'Codex', 'bin');

    try {
      const programs = installedPrograms(directory);
      const order = search.split(delimiter).map(normalizedFolder);
      let rank = Infinity;
      let newest = -Infinity;

      for (const [path, modified] of programs) {
        const index = order.indexOf(normalizedFolder(dirname(path)));
        const priority = index < 0 ? Infinity : index;

        if (priority > rank) {
          continue;
        }

        if (priority === rank) {
          if (modified <= newest) {
            continue;
          }
        }

        selected = path;
        rank = priority;
        newest = modified;
      }
    } catch {
      // 没有桌面版或当前宿主无法访问安装目录。
    }
  }

  return selected;
}

function normalizedFolder(value: string) {

  const path = normalize(value.replace(/^"|"$/gu, '')).toLowerCase();
  return path.replace(/[\\/]$/u, '');
}
