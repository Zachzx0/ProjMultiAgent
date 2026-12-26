import { realpathSync } from 'node:fs';
import type { WorkspaceFolder } from 'vscode';

// 只将宿主认可、且能够确认真实位置的本机根目录交给后台。
export function trustedRoots(bTrusted: boolean, remote: string, folders: readonly WorkspaceFolder[]) {

  const roots = new Map<string, WorkspaceFolder>();

  if (bTrusted) {
    if (!remote) {
      for (const folder of folders) {
        if (folder.uri.scheme !== 'file') {
          continue;
        }

        if (/^[\\/]{2}/.test(folder.uri.fsPath)) {
          continue;
        }

        try {
          roots.set(realpathSync.native(folder.uri.fsPath), folder);
        } catch {
          // 根目录不可解析时不能复用曾经登记过的身份。
        }
      }
    }
  }

  return roots;
}
