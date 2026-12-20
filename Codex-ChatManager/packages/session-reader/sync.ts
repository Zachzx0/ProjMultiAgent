import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as pause } from 'node:timers/promises';
import { Store } from '../database/store';
import { FileIndex, logFiles } from './files';
import { MetadataReader } from './catalog';
import { syncActivity } from './activity';
import { syncProjects } from './projects';

export class Synchronizer {
  public diagnostics: string[] = [];

  public bScanning = false;

  public bytes = 0;

  public checkedFiles = 0;

  public totalFiles = 0;

  private readonly home: string;

  private readonly binary: string;

  private readonly store: Store;

  private readonly reader: MetadataReader;

  private readonly files: FileIndex;

  private readonly watchers: FSWatcher[] = [];

  private bStarted = false;

  private bPending = false;

  private timer?: ReturnType<typeof setInterval>;

  private nextNative = 0;

  private running = Promise.resolve();

  public constructor(store: Store, home: string, binary = '') {

    this.home = home;
    this.binary = binary;
    this.store = store;
    this.files = new FileIndex(store);
    this.reader = new MetadataReader(home, store);
  }

  public start() {

    if (this.bStarted) {
      return;
    }

    for (const directory of ['sessions', 'archived_sessions']) {
      try {
        const watcher = watch(join(this.home, directory), { recursive: true, persistent: false }, this.changed.bind(this));
        watcher.on('error', this.changed.bind(this));
        this.watchers.push(watcher);
      } catch {
        /* 缺失目录和不支持递归监听的平台由定期核对补齐。 */
      }
    }

    clearInterval(this.timer);
    this.timer = setInterval(this.rescan.bind(this), 60000).unref();
    this.bStarted = true;
    void this.rescan();
  }

  public rescan() {

    if (!this.bScanning) {
      this.bScanning = true;
      this.running = this.sync().catch(this.failed.bind(this)).finally(this.finished.bind(this));
    }

    return this.running;
  }

  public async stop() {

    this.bStarted = false;
    this.nextNative = 0;
    clearInterval(this.timer);

    for (const watcher of this.watchers) {
      watcher.close();
    }

    this.watchers.length = 0;
    await this.running;
  }

  private changed() {

    if (!this.bPending) {
      this.bPending = true;
      setTimeout(this.delayed.bind(this), 1000).unref();
    }
  }

  private delayed() {

    this.bPending = false;

    if (this.bStarted) {
      if (this.bScanning) {
        this.changed();
      } else {
        void this.rescan();
      }
    }
  }

  private finished() {

    this.bScanning = false;
  }

  private failed() {

    this.diagnostics.push('本次同步未完成，请检查读取权限或索引完整性。已保留可用记录。');
  }

  private async sync() {

    this.bytes = 0;
    this.checkedFiles = 0;
    this.totalFiles = 0;
    const notes: string[] = [];
    this.diagnostics = notes;

    if (existsSync(this.home)) {
      await this.readSources(notes);
    } else {
      notes.push('没有找到本机 Codex 数据目录。');
    }
  }

  private async readSources(notes: string[]) {

    if (Date.now() >= this.nextNative) {
      syncProjects(this.home, this.store, notes);
      await this.metadata(notes);
      this.nextNative = Date.now() + 55000;
    }

    const files = logFiles(this.home);
    this.totalFiles = files.length;
    const paths = new Set<string>();
    const ids = new Set<string>();
    let compressed = 0;
    let errors = 0;
    let failed = 0;
    let duplicate = 0;

    for (const file of files) {
      paths.add(file.path);

      try {
        const result = await this.files.scan(file);
        errors += result.errors;
        this.bytes += result.bytes;

        if (/\.zst$/i.test(file.path)) {
          compressed += 1;
        }

        if (ids.has(result.id)) {
          duplicate += 1;
        }

        ids.add(result.id);
      } catch {
        failed += 1;
      }

      this.checkedFiles += 1;

      if (this.checkedFiles % 40 === 0) {
        await pause();
      }
    }

    this.files.reconcile(paths);
    const names = this.reader.names();

    if (syncActivity(this.home, this.store)) {
      notes.push('部分回合状态无法读取，保留服务已确认的状态。');
    }

    notes.push('会话文件 ' + files.length + ' 份，名称索引 ' + names.count + ' 条。');

    if (compressed) {
      notes.push('已读取 ' + compressed + ' 份压缩记录。');
    }

    if (failed) {
      notes.push('未能读取 ' + failed + ' 个文件，可能正在移动或被占用。');
    }

    if (errors + names.errors) {
      notes.push('已跳过 ' + (errors + names.errors) + ' 条格式异常记录。');
    }

    if (duplicate) {
      notes.push('合并了 ' + duplicate + ' 份具有相同会话标识的记录。');
    }

    const { count } = this.store.get<{ count: number }>(
      "SELECT count(*) count FROM sessions WHERE available=1 AND path='' AND NOT EXISTS(SELECT 1 FROM message_index WHERE id=sessions.id)",
    );
    notes.push('仅有元数据的会话 ' + count + ' 条，可能尚未同步正文或原文件已移动。');
  }

  private async metadata(notes: string[]) {

    let bFallback = true;
    this.store.sql("UPDATE activity SET runtime='unknown' WHERE owner=''").run();

    if (this.binary) {
      try {
        const rows = await this.reader.listNative(this.binary);
        notes.push('App Server 返回 ' + rows.length + ' 条，含归档和子会话。');

        if (this.reader.unavailable) {
          notes.push('有 ' + this.reader.unavailable + ' 条会话无法读取分页正文，已保留元数据。');
        }

        bFallback = rows.length === 0;
      } catch {
        notes.push('App Server 不可用，切换到本机只读索引。');
      }
    }

    if (bFallback) {
      const result = this.reader.sqlite();
      notes.push('只读数据库返回 ' + result.count + ' 条。');

      if (result.failed) {
        notes.push('有 ' + result.failed + ' 个数据库不可读或版本不兼容。');
      }
    }
  }
}
