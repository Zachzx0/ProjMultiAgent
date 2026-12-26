import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

export function editorBinary() {

  const candidates = [];

  if (process.env.VSCODE_BIN) {
    candidates.push(process.env.VSCODE_BIN);
  } else {
    for (const part of (process.env.PATH ?? '').split(delimiter)) {
      const folder = part.replace(/^"|"$/gu, '');

      if (!isAbsolute(folder)) {
        continue;
      }

      if (existsSync(join(folder, 'code.cmd'))) {
        candidates.push(join(folder, '..', 'Code.exe'));
      }
    }

    candidates.push('C:/Application/Microsoft VS Code/Code.exe');
  }

  const path = candidates.find(existsSync);

  if (!path) {
    throw new Error('请用 VSCODE_BIN 指向 VS Code 可执行文件的绝对路径。');
  }

  return path;
}
