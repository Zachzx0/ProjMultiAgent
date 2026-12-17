import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Store } from '../database/store';
import { isOrdinary } from './files';
import { string, timestamp, validId } from './record';

interface TurnState {
  id: string;

  runtime: string;

  confirmed: number;
}

const statuses: Record<string, string> = {
  completed: 'idle', interrupted: 'terminated', failed: 'error', inProgress: 'running',
};

// 未完成的回合在客户端崩溃后可能长期残留。缺少近期活动时不推断为正在运行。
const freshness = 10 * 60 * 1000;

function byVersion(left: string, right: string) {

  return right.localeCompare(left, 'en', { numeric: true });
}

function readLatest(path: string) {

  const db = new DatabaseSync(path, { readOnly: true });
  const rows: TurnState[] = [];

  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000;');
    const latest = db.prepare(`SELECT t.thread_id,t.status,t.started_at,t.completed_at FROM thread_turns t
      JOIN (SELECT thread_id,max(rollout_ordinal) pos FROM thread_turns GROUP BY thread_id) last
      ON last.thread_id=t.thread_id AND last.pos=t.rollout_ordinal`);

    for (const item of latest.iterate()) {
      const id = string(item.thread_id);
      const status = string(item.status);

      if (!validId(id)) {
        continue;
      }

      if (Object.hasOwn(statuses, status)) {
        const confirmed = timestamp(item.completed_at ?? item.started_at);
        rows.push({ id, runtime: statuses[status], confirmed });
      }
    }
  } finally {
    db.close();
  }

  return rows;
}

function storeLatest(store: Store, rows: TurnState[]) {

  const write = store.sql(`INSERT INTO activity(id,runtime,confirmed)
    SELECT id,?,? FROM sessions WHERE id=? AND available=1
    ON CONFLICT(id) DO UPDATE SET runtime=excluded.runtime,confirmed=excluded.confirmed
    WHERE activity.owner='' AND activity.runtime NOT IN ('approval','input')
      AND (activity.runtime='unknown' OR activity.confirmed<=excluded.confirmed)
      AND (activity.runtime<>excluded.runtime OR activity.confirmed<>excluded.confirmed)`);
  const recent = store.sql('SELECT max(modified)/1000000 AS time FROM sync_cursors WHERE id=?');
  const cutoff = Date.now() - freshness;

  for (const row of rows) {
    let { runtime, confirmed } = row;

    if (runtime === 'running') {
      const file = recent.get(row.id);

      if (file) {
        confirmed = Math.max(confirmed, Math.trunc(Number(file.time)));
      }

      if (confirmed < cutoff) {
        runtime = 'unknown';
      }
    }

    write.run(runtime, confirmed, row.id);
  }
}

export function syncActivity(home: string, store: Store) {

  const files = readdirSync(home).sort(byVersion);
  let failures = 0;

  for (const name of files) {
    if (!/^thread_history(?:_\d+)?\.sqlite$/.test(name)) {
      continue;
    }

    const path = join(home, name);

    if (!isOrdinary(path)) {
      continue;
    }

    try {
      const rows = readLatest(path);
      store.transaction(storeLatest.bind(null, store, rows));
      break;
    } catch {
      failures += 1;
    }
  }

  return failures;
}
