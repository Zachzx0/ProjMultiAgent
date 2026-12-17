import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readSync, readFileSync, readdirSync, type BigIntStats } from 'node:fs';
import { basename, join } from 'node:path';
import { setImmediate as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { zstdDecompress } from 'node:zlib';
import { Store } from '../database/store';
import { blankSession } from '../protocol/types';
import { RecordReader, validId } from './record';

interface Cursor {
  id: string;

  path: string;

  identity: string;

  fingerprint: string;

  offset: number;

  size: number;

  modified: number;

  errors: number;
}

export interface LogFile {
  path: string;

  bArchived: boolean;
}

const decompress = promisify(zstdDecompress);
const archiveSuffix = /\.zst$/i;

function newestFirst(left: LogFile, right: LogFile) {

  return basename(right.path).localeCompare(basename(left.path), 'en');
}

async function readArchive(fd: number, size: number) {

  if (size > 256 * 1024 * 1024) {
    throw new Error('压缩记录超出单文件读取上限');
  }

  let data = await decompress(readFileSync(fd), { maxOutputLength: 512 * 1024 * 1024 });

  if (!data.length) {
    throw new Error('压缩记录为空');
  }

  /* 压缩包已经完整关闭，最后一条记录可以不带换行。 */
  if (data.at(-1) !== 10) {
    data = Buffer.concat([data, Buffer.from('\n')]);
  }

  return data;
}

export function isOrdinary(path: string) {

  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat ? stat.isFile() : false;
}

export function logFiles(home: string) {

  const result = new Map<string, LogFile>();

  for (const name of ['sessions', 'archived_sessions']) {
    const root = join(home, name);
    const info = lstatSync(root, { throwIfNoEntry: false });

    if (!info) {
      continue;
    }

    if (!info.isDirectory()) {
      continue;
    }

    const directories = [root];

    for (const directory of directories) {
      for (const file of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, file.name);

        if (file.isDirectory()) {
          directories.push(path);
        } else if (file.isFile()) {
          if (/^rollout-[^/\\]+\.jsonl(?:\.zst)?$/i.test(file.name)) {
            const key = path.replace(archiveSuffix, '');

            if (key === path) {
              result.set(key, { path, bArchived: name === 'archived_sessions' });
            } else if (!result.has(key)) {
              result.set(key, { path, bArchived: name === 'archived_sessions' });
            }
          }
        }
      }
    }
  }

  return [...result.values()].sort(newestFirst);
}

function identity(stat: BigIntStats) {

  return [stat.dev, stat.ino, stat.birthtimeNs].join('/');
}

function fingerprint(fd: number, offset: number) {

  const size = Math.min(512, offset);
  const buffer = Buffer.alloc(size);
  const hash = createHash('sha256');

  for (const position of [0, Math.floor((offset - size) / 2), offset - size]) {
    readSync(fd, buffer, 0, size, position);
    hash.update(buffer);
  }

  return hash.digest('hex');
}

function canAppend(fd: number, cursor: Cursor, file: Cursor) {

  let bMatch = false;

  if (cursor.identity === file.identity) {
    if (cursor.size <= file.size) {
      bMatch = fingerprint(fd, cursor.offset) === cursor.fingerprint;

      if (cursor.size === file.size) {
        if (cursor.modified !== file.modified) {
          bMatch = false;
        }
      }
    }
  }

  return bMatch;
}

function idFromPath(path: string) {

  const match = /([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})\.jsonl$/i.exec(basename(path.replace(archiveSuffix, '')));
  return match ? match[1] : '';
}

export class FileIndex {
  private readonly store: Store;

  public constructor(store: Store) {

    this.store = store;
  }

  public async scan(file: LogFile) {

    const { path } = file;
    const stat = lstatSync(path, { bigint: true });
    const next: Cursor = {
      path, id: idFromPath(path), identity: identity(stat), size: Number(stat.size),
      offset: 0, modified: Number(stat.mtimeNs), errors: 0, fingerprint: '',
    };
    let result = { bytes: 0, errors: 0, id: '' };

    if (!stat.isFile()) {
      throw new Error('会话记录类型发生变化');
    }

    /* 旧索引可能把分支写到了父会话名下，父、子两个文件都要重新核对。 */
    const cursor = this.store.get<Cursor>(`SELECT c.* FROM sync_cursors c JOIN sessions s
      ON s.id=c.id AND s.path=c.path WHERE c.path=?`, path);
    let bReusable = Boolean(cursor);

    if (cursor) {
      if (next.id) {
        bReusable = cursor.id === next.id;
      }
    }

    let bUnchanged = false;

    if (bReusable) {
      if (cursor.identity === next.identity) {
        if (cursor.modified === next.modified) {
          bUnchanged = cursor.size === next.size;
        }
      }
    }

    if (bUnchanged) {
      result = { bytes: 0, errors: cursor.errors, id: cursor.id };
    } else {
      result = await this.readFile(file, next, bReusable ? cursor : undefined);
    }

    return result;
  }

  private async readFile(file: LogFile, next: Cursor, cursor?: Cursor) {

    const { path } = file;
    const fd = openSync(path, 'r');
    let result = { bytes: 0, errors: 0, id: '' };

    try {
      if (identity(fstatSync(fd, { bigint: true })) !== next.identity) {
        throw new Error('文件已替换');
      }

      let archive;

      if (archiveSuffix.test(path)) {
        archive = await readArchive(fd, next.size);
      } else if (cursor) {
        if (canAppend(fd, cursor, next)) {
          next.id = cursor.id;
          next.offset = cursor.offset;
          next.errors = cursor.errors;
        }
      }

      const from = next.offset;
      const row = blankSession(next.id);
      row.path = path;
      row.bArchived = file.bArchived;
      const reader = new RecordReader(row, from > 0);

      if (next.offset > 0) {
        reader.previous = this.store.get<typeof reader.previous>(
          'SELECT role,digest,channel FROM last_message WHERE id=?', next.id,
        ) ?? reader.previous;
      }

      await this.readLines(fd, next, reader, archive);
      result = { bytes: next.offset - from, errors: next.errors, id: reader.row.id };
    } finally {
      closeSync(fd);
    }

    return result;
  }

  public reconcile(files: Set<string>) {

    const rows = this.store.all<Cursor>('SELECT path,id FROM sync_cursors');

    for (const row of rows) {
      if (!files.has(row.path)) {
        this.store.transaction(this.forget.bind(this, row.path));
      }
    }
  }

  private async readLines(fd: number, cursor: Cursor, reader: RecordReader, archive?: Buffer) {

    const block = Buffer.alloc(512 * 1024);
    let carry: Buffer = Buffer.alloc(0);
    let position = cursor.offset;
    let bReset = position === 0;
    const length = archive ? archive.length : cursor.size;

    while (position < length) {
      const endPosition = Math.min(position + block.length, length);
      let count: number;

      if (archive) {
        count = archive.copy(block, 0, position, endPosition);
      } else {
        count = readSync(fd, block, 0, endPosition - position, position);
      }

      if (!count) {
        break;
      }

      const offset = position - carry.length;
      position += count;
      const buffer = Buffer.concat([carry, block.subarray(0, count)]);
      let start = 0;
      let end = buffer.indexOf(10);

      while (end >= 0) {
        if (end > start) {
          reader.accept(buffer.toString('utf8', start, end), offset + start);
        }

        start = end + 1;
        end = buffer.indexOf(10, start);
      }

      carry = buffer.subarray(start);
      cursor.offset = offset + start;
      cursor.errors += reader.errors;
      reader.errors = 0;

      if (validId(reader.row.id)) {
        if (start > 0) {
          cursor.id = reader.row.id;
          /* 消息序号固定为解压后的字节位置，文件游标只按磁盘上的完整压缩包复用。 */
          if (archive) {
            cursor.offset = position === length ? cursor.size : 0;
          } else {
            cursor.fingerprint = fingerprint(fd, cursor.offset);
          }

          this.store.transaction(this.flush.bind(this, cursor, reader, bReset, position === length));
          reader.entries = [];
          bReset = false;
        }
      } else if (position === length) {
        cursor.errors += 1;
      }

      if (position < length) {
        await pause();
      }
    }

    if (!cursor.offset) {
      this.store.transaction(this.forget.bind(this, cursor.path));
    }
  }

  private forget(path: string) {

    const old = this.store.get<{ id: string }>('SELECT id FROM sessions WHERE path=?', path);

    if (old) {
      this.store.sql('DELETE FROM message_index WHERE id=?').run(old.id);
      this.store.sql('DELETE FROM last_message WHERE id=?').run(old.id);
      this.store.sql("UPDATE sessions SET available=0,path='',summary='',lastAt=0 WHERE id=?").run(old.id);
    }

    this.store.sql('DELETE FROM sync_cursors WHERE path=?').run(path);
  }

  private flush(cursor: Cursor, reader: RecordReader, bReset: boolean, bLast: boolean) {

    const { id, path, identity: fileId, offset, size, modified, errors } = cursor;

    if (bReset) {
      this.forget(path);
      this.store.sql('DELETE FROM message_index WHERE id=?').run(id);
      this.store.sql('DELETE FROM indexed_pages WHERE id=?').run(id);
      this.store.sql("UPDATE sessions SET title='', summary='', lastAt=0, updated=0 WHERE id=? AND sources='记录文件'").run(id);
    }

    this.store.upsert(reader.row, '记录文件');

    for (const entry of reader.entries) {
      this.store.append(id, entry);
    }

    this.store.refreshSummary(id);
    const { role, digest, channel } = reader.previous;
    this.store.sql('INSERT OR REPLACE INTO last_message VALUES(?,?,?,?)').run(id, role, digest, channel);
    this.store.sql('INSERT OR REPLACE INTO sync_cursors(path,id,identity,offset,size,modified,fingerprint,errors) VALUES(?,?,?,?,?,?,?,?)')
      .run(path, id, fileId, offset, bLast ? size : offset, modified, cursor.fingerprint, errors);
  }
}
