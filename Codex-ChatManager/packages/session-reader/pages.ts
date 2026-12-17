import type { Store } from '../database/store';
import type { JsonMap } from '../codex-client/rpc';
import type { NativeSession } from '../protocol/types';
import { RecordReader, object, string, timestamp } from './record';

interface HistoryClient {
  request(method: string, params: JsonMap, timeout: number): Promise<JsonMap>;
}

function entries(value: unknown) {

  return Array.isArray(value) ? value.map(object) : [];
}

export class NativePages {
  private readonly store: Store;

  public constructor(store: Store) {

    this.store = store;
  }

  public async index(client: HistoryClient, row: NativeSession) {

    const seen = new Set<string>();
    const reader = new RecordReader(row);
    let cursor = '';
    let sequence = 0;

    do {
      seen.add(cursor);
      const page = await client.request('thread/turns/list', {
        threadId: row.id, itemsView: 'full', sortDirection: 'asc', cursor: cursor || null, limit: 30,
      }, 10000);

      for (const turn of entries(page.data)) {
        for (const item of entries(turn.items)) {
          const time = timestamp(item.completedAtMs ?? item.startedAtMs ?? turn.completedAt ?? turn.startedAt);
          reader.acceptItem(item, time, sequence);
          sequence += 1;
        }
      }

      cursor = string(page.nextCursor);

      if (cursor) {
        if (seen.has(cursor)) {
          throw new Error('重复的分页标识');
        }
      }
    } while (cursor);

    this.store.transaction(this.save.bind(this, reader));
  }

  public needsHistory(row: NativeSession) {

    const previous = this.store.get<{ updated: number }>('SELECT updated FROM indexed_pages WHERE id=?', row.id);
    let bLoad = true;

    if (previous) {
      bLoad = previous.updated !== row.updated;
    }

    if (bLoad) {
      bLoad = !this.store.get('SELECT 1 FROM sync_cursors WHERE id=?', row.id);
    }

    return bLoad;
  }

  private save(reader: RecordReader) {

    const { row } = reader;

    if (this.needsHistory(row)) {
      this.store.sql('DELETE FROM message_index WHERE id=?').run(row.id);
      this.store.upsert(row, '分页历史');

      for (const entry of reader.entries) {
        this.store.append(row.id, entry);
      }

      this.store.refreshSummary(row.id);
      this.store.sql('INSERT OR REPLACE INTO indexed_pages VALUES(?,?)').run(row.id, row.updated);
    }
  }
}
