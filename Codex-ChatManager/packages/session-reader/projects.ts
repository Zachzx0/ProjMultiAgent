import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Store } from '../database/store';
import { canonical } from './paths';

const desktopState = z.object({
  'local-projects': z.record(z.string(), z.object({ rootPaths: z.array(z.string()) })).default({}),
  'thread-project-assignments': z.record(z.string(), z.unknown()).default({}),
  'projectless-thread-ids': z.array(z.string()).default([]),
});
const localAssignment = z.object({ projectKind: z.literal('local'), projectId: z.string() });

function replaceProjects(store: Store, state: z.infer<typeof desktopState>) {

  store.db.exec('DELETE FROM desktop_roots; DELETE FROM desktop_threads;');
  const roots = store.sql('INSERT OR IGNORE INTO desktop_roots VALUES (?,?)');
  const folders = new Map<string, string>();

  for (const [id, project] of Object.entries(state['local-projects'])) {
    for (const folder of project.rootPaths) {
      const root = canonical(folder);

      if (root) {
        roots.run(root, folder);
        folders.set(id, folders.get(id) ?? root);
      }
    }
  }

  const threads = store.sql('INSERT OR REPLACE INTO desktop_threads VALUES (?,?)');

  for (const [id, value] of Object.entries(state['thread-project-assignments'])) {
    const assignment = localAssignment.safeParse(value);

    if (assignment.success) {
      const root = folders.get(assignment.data.projectId);

      if (root) {
        store.sql('INSERT INTO desktop_threads SELECT ?,folder FROM desktop_roots WHERE root=?').run(id, root);
      }
    }
  }

  for (const id of state['projectless-thread-ids']) {
    threads.run(id, '无工作区');
  }
}

export function syncProjects(home: string, store: Store, notes: string[]) {

  const file = join(home, '.codex-global-state.json');

  try {
    let state = desktopState.parse({});

    if (existsSync(file)) {
      state = desktopState.parse(JSON.parse(readFileSync(file, 'utf8')));
    }

    store.transaction(replaceProjects.bind(null, store, state));
  } catch {
    notes.push('无法同步 Codex 项目文件夹，保留上次读取的项目。');
  }
}
