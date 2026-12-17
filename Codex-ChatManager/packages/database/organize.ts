import { Store } from './store';
import type { Query } from '../protocol/types';

export interface Edit {
  id: string;

  alias?: string;

  tags?: string[];

  note?: string;

  archive?: number;

  cursor?: number;
}

export class Organizer {
  private readonly store: Store;

  public constructor(store: Store) {

    this.store = store;
  }

  public edit(patch: Edit) {

    const { id, alias, tags, note, archive, cursor } = patch;
    this.ensure(id);

    if (alias !== undefined) {
      this.store.sql('UPDATE session_metadata SET alias=? WHERE id=?').run(alias.trim(), id);
    }

    if (note !== undefined) {
      this.store.sql('UPDATE session_metadata SET note=? WHERE id=?').run(note, id);
    }

    if (tags !== undefined) {
      this.store.sql('DELETE FROM session_tags WHERE id=?').run(id);

      for (const tag of tags) {
        this.addTag(id, tag);
      }
    }

    if (archive !== undefined) {
      this.store.sql('UPDATE session_metadata SET archive=? WHERE id=?').run(archive, id);
    }

    if (cursor !== undefined) {
      this.store.sql('INSERT OR REPLACE INTO session_read_states VALUES(?,?)').run(id, cursor);
    }

    return { id };
  }

  public pin(id: string, bPinned: boolean) {

    this.ensure(id);
    this.store.sql('UPDATE session_metadata SET pinned=? WHERE id=?').run(Number(bPinned), id);
    return { id, bPinned };
  }

  public addTag(id: string, tag: string) {

    this.store.requireSession(id);
    this.store.sql('INSERT OR IGNORE INTO tags VALUES(?)').run(tag);
    this.store.sql('INSERT OR IGNORE INTO session_tags VALUES(?,?)').run(id, tag);
    return { id, tag };
  }

  public draft(id: string, text: string) {

    this.store.requireSession(id);
    this.store.sql('INSERT OR REPLACE INTO session_drafts VALUES(?,?)').run(id, text);
    return { id };
  }

  public preset(name: string, query: Query, bRemove: boolean) {

    if (bRemove) {
      this.store.sql('DELETE FROM saved_filters WHERE name=?').run(name);
    } else {
      this.store.sql('INSERT OR REPLACE INTO saved_filters VALUES(?,?)').run(name, JSON.stringify(query));
    }

    return { name };
  }

  private ensure(id: string) {

    this.store.requireSession(id);
    this.store.sql('INSERT OR IGNORE INTO session_metadata(id) VALUES(?)').run(id);
  }
}
