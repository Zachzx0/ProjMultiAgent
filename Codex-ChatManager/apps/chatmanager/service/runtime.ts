import { errorText } from '../../../packages/chatmanager/protocol';
import { ModelCatalog } from './catalog';
import { Actions } from './actions';
import { Dispatcher, type Gate } from './dispatch';
import { Reservations } from './reservations';
import { activity, disconnectBook, recoverBook } from './lifecycle';
import type { WorkspaceStore } from './store';
import type { Provider } from './provider';
import { Review } from './review';
import { ProjectRuns } from './project-runs';

export class Runtime implements Gate {
  public readonly catalog: ModelCatalog;

  public readonly actions: Actions;

  public readonly reservations = new Reservations();

  public readonly runs: ProjectRuns;

  private readonly online = new Set<string>();

  private readonly dispatcher: Dispatcher;

  private readonly database: WorkspaceStore;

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

  public enter(project: string) {

    this.online.add(project);
  }

  public locked(project: string) {

    return this.runs.locked(project);
  }

  public connected(project: string) {

    let bOnline = false;

    if (!this.warning) {
      bOnline = this.online.has(project);
    }

    return bOnline;
  }

  public leave(project: string) {

    this.online.delete(project);

    try {
      for (const item of this.database.library.allBooks()) {
        if (item.project === project) {
          if (disconnectBook(item.book)) {
            activity(item.book);
            this.database.library.event(project, item.book, '', '最后一个客户端已断开，立即请求暂停');
          }
        }
      }
    } catch (error) {
      this.fault(error);
    } finally {
      this.runs.stopProject(project);
      this.dispatcher.stopProject(project);
      this.progress();
    }
  }

  public notify() {

    if (!this.bQueued) {
      setImmediate(this.drain.bind(this));
      this.bQueued = true;
    }
  }

  public fault(problem: unknown) {

    this.warning = '后台停止派发，请核对本机记录和工程状态后重启。' + errorText(problem);

    for (const project of this.online) {
      this.runs.stopProject(project);
      this.dispatcher.stopProject(project);
    }
  }

  public progress() {

    if (!this.warning) {
      try {
        this.runs.stopExpired();
        const records = this.database.library.allBooks();
        this.reservations.refresh(records);

        for (const item of records) {
          this.dispatcher.progress(item);
        }
      } catch (error) {
        this.fault(error);
      }
    }
  }

  private drain() {

    this.bQueued = false;
    this.progress();
  }
}
