import { errorText } from '../../../packages/chatmanager/protocol';
import { ModelCatalog } from './catalog';
import { Actions } from './actions';
import { Dispatcher, type Gate } from './dispatch';
import { Reservations } from './reservations';
import { activity, pendingCount, recoverBook } from './lifecycle';
import type { WorkspaceStore } from './store';
import type { Provider } from './provider';
import { Review } from './review';
import { ProjectRuns } from './project-runs';

export class Runtime implements Gate {
  public readonly catalog: ModelCatalog;

  public readonly actions: Actions;

  public readonly reservations = new Reservations();

  public readonly runs: ProjectRuns;

  private listener?: () => void;

  private readonly dispatcher: Dispatcher;

  private readonly database: WorkspaceStore;

  private readonly fileChanged = this.notify.bind(this);

  private warning = '';

  private bQueued = false;

  public constructor(database: WorkspaceStore, provider: Provider) {

    this.database = database;
    this.catalog = new ModelCatalog(database.library, provider);
    const review = new Review(database.library, this.reservations);
    this.runs = new ProjectRuns(this, database, this.reservations);
    this.actions = new Actions(database, this.catalog, review, this.runs);
    this.dispatcher = new Dispatcher(database, this.reservations, this, provider);

    for (const { project, book } of database.library.allBooks()) {
      if (recoverBook(book)) {
        activity(book);
        database.library.event(project, book, '', '后台重启 · 未自动重新派发');
      }
    }
  }

  public snapshot() {

    return this.catalog.snapshot(this.warning);
  }

  public onProgress(listener: () => void) {

    this.listener = listener;
  }

  public locked(project: string) {

    return this.runs.locked(project);
  }

  public available() {

    return !this.warning;
  }

  public hasPendingWork() {

    let bPending = this.bQueued;

    if (!bPending) {
      bPending = this.runs.busy();
    }

    if (!bPending) {
      for (const { book } of this.database.library.allBooks()) {
        if (pendingCount(book) > 0) {
          bPending = true;
          break;
        }
      }
    }

    return bPending;
  }

  public notify() {

    if (!this.bQueued) {
      setImmediate(this.drain.bind(this));
      this.bQueued = true;
    }
  }

  public fault(problem: unknown) {

    this.warning = '后台停止派发，请核对本机记录和工程状态后重启。' + errorText(problem);

    this.runs.stopAll();
    this.dispatcher.stopAll();
  }

  public progress() {

    if (!this.warning) {
      try {
        this.runs.stopExpired();
        const records = this.database.library.allBooks();

        for (const item of records) {
          this.dispatcher.pauseChangedFiles(item);
        }

        this.reservations.refresh(records);

        for (const item of records) {
          this.dispatcher.progress(item);
        }

        this.reservations.monitor(records, this.fileChanged);
      } catch (error) {
        this.fault(error);
      }
    }
  }

  private drain() {

    this.bQueued = false;
    this.progress();

    if (this.listener) {
      this.listener();
    }
  }
}
