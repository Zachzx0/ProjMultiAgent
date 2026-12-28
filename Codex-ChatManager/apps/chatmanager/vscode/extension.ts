import { realpathSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import {
  commands, env, EventEmitter, ThemeIcon, TreeItem, TreeItemCollapsibleState, Uri,
  window, workspace, type ExtensionContext, type TreeDataProvider, type WorkspaceFolder,
} from 'vscode';
import { EDITOR, errorText, idSchema, type Project, type Snapshot, type View } from '../../../packages/chatmanager/protocol';
import { Channel } from '../../../packages/chatmanager/channel';
import { phaseOf, stateOf, liveChildOf, matchesId } from '../../../packages/chatmanager/records';
import { Editor } from './editor';
import { trustedRoots } from './roots';

function localRoots() {

  return trustedRoots(workspace.isTrusted, env.remoteName ?? '', workspace.workspaceFolders ?? []);
}

function dirtyPaths(root: string) {

  const paths: string[] = [];

  for (const document of workspace.textDocuments) {
    if (!document.isDirty) {
      continue;
    }

    if (document.uri.scheme !== 'file') {
      continue;
    }

    let path = document.uri.fsPath;

    try {
      path = realpathSync.native(path);
    } catch {
      // 尚未落盘的新文件仍按目标路径保护。
    }

    const local = relative(root, path);

    if (!isAbsolute(local) && !local.startsWith('..')) {
      paths.push(path);
    }
  }

  return paths;
}

class Folder {
  public readonly channel: Channel;

  public current: Snapshot;

  private editor?: Editor;

  private buffers = '';

  private readonly changed: () => void;

  public constructor(channel: Channel, snapshot: Snapshot, changed: () => void) {

    this.channel = channel;
    this.current = snapshot;
    this.changed = changed;
  }

  public open(topic: string) {

    const editor = this.editor;

    if (editor && !editor.disposed) {
      editor.focus(topic);
    } else {
      this.editor = new Editor(this.channel, this.current, topic, this.apply.bind(this));
    }
  }

  public async reportBuffers() {

    const paths = dirtyPaths(this.current.project.path);
    const fingerprint = JSON.stringify(paths);

    if (fingerprint !== this.buffers) {
      await this.channel.request({ op: 'buffers', binding: this.current.binding, paths });
      this.buffers = fingerprint;
    }
  }

  public async refresh() {

    try {
      await this.reportBuffers();
      const view = await this.channel.request({ op: 'read', binding: this.current.binding });
      this.apply(view);
    } catch (error) {
      this.channel.close();
      throw error;
    }
  }

  public close() {

    if (this.editor) {
      this.editor.close();
    }

    this.channel.close();
  }

  private apply(view: View) {

    const next = view.current;

    if (next) {
      if (next.library.revision >= this.current.library.revision) {
        const bChanged = JSON.stringify(this.current.library.records) !== JSON.stringify(next.library.records);
        const previousCount = this.current.editors + this.current.desktops;
        this.current = next;

        if (bChanged) {
          this.changed();
        } else if (previousCount !== next.editors + next.desktops) {
          this.changed();
        }
      }
    }
  }
}

class Row extends TreeItem {
  public readonly folder: Folder;

  public readonly topic: string;

  public constructor(folder: Folder, title: string, topic: string, bLeaf = false) {

    const state = bLeaf ? TreeItemCollapsibleState.None : TreeItemCollapsibleState.Expanded;
    super(title, state);
    this.folder = folder;
    this.topic = topic;
    this.id = [folder.current.project.id, topic, String(bLeaf)].join('/');
    this.command = { title: '打开会话面板', command: 'chatmanager.open', arguments: [this] };
    let icon = 'root-folder';

    if (topic) {
      icon = bLeaf ? 'comment-discussion' : 'list-tree';
    }

    this.iconPath = new ThemeIcon(icon);
  }
}

function projectOption(project: Project) {

  return { label: project.name, description: project.id, project };
}

function sameProject(id: string, project: Project) {

  return project.id === id;
}

class ProjectTree implements TreeDataProvider<Row> {
  public readonly events = new EventEmitter<void>();

  public readonly onDidChangeTreeData = this.events.event;

  private readonly folders = new Map<string, Folder>();

  private readonly timer = setInterval(this.poll.bind(this), 2500);

  private cycle: Promise<void> = Promise.resolve();

  private bDisposed = false;

  private bPolling = false;

  private readonly context: ExtensionContext;

  public constructor(context: ExtensionContext) {

    this.context = context;
  }

  public switchProject() {

    this.cycle = this.cycle.then(this.pickFolder.bind(this)).catch(this.report.bind(this));
    return this.cycle;
  }

  public getTreeItem(item: Row) {

    return item;
  }

  public getChildren(parent?: Row) {

    const rows: Row[] = [];

    if (!parent) {
      const roots = localRoots();

      for (const folder of this.folders.values()) {
        const { project, editors, desktops } = folder.current;
        const root = roots.get(project.path);

        if (!root) {
          continue;
        }

        const row = new Row(folder, root.name, '');
        row.description = `${project.name} · ${editors + desktops} 端在线 · ${project.path}`;
        row.tooltip = project.path;
        rows.push(row);
      }
    } else if (!parent.topic) {
      for (const item of parent.folder.current.library.records) {
        if (item.state === 'live') {
          const row = new Row(parent.folder, item.name, item.id);
          row.description = phaseOf(item) + ' · ' + new Date(item.modified).toLocaleDateString('zh-CN');
          row.tooltip = item.name + '\n创建时间　' + new Date(item.created).toLocaleString('zh-CN')
            + '\n最近修改　' + new Date(item.modified).toLocaleString('zh-CN');
          rows.push(row);
        }
      }
    } else {
      const [requirement, parentId = ''] = parent.topic.split('/');
      const book = parent.folder.current.library.records.find(matchesId.bind(null, requirement));

      if (book) {
        for (const item of book.sessions) {
          if (item.parent !== parentId) {
            continue;
          }

          if (stateOf(book, item.id) !== 'live') {
            continue;
          }

          const bLeaf = !book.sessions.some(liveChildOf.bind(null, item.id));
          const row = new Row(parent.folder, item.name, requirement + '/' + item.id, bLeaf);
          row.description = item.bEnabled ? item.stage : item.stage + ' · 已禁用';

          if (item.activity) {
            row.description += ' · ' + item.activity;
          }

          row.iconPath = new ThemeIcon(stageIcon(item.stage, item.bEnabled));
          rows.push(row);
        }
      }
    }

    return rows;
  }

  public async open(item?: unknown, selected?: unknown) {

    await this.cycle;
    const roots = localRoots();

    if (item instanceof Row) {
      const path = item.folder.current.project.path;

      if (roots.has(path)) {
        if (this.folders.get(path) === item.folder) {
          item.folder.open(item.topic);
        }
      }
    } else {
      const paths = [...this.folders.keys()];
      let path = paths[0];

      if (item instanceof Uri) {
        path = '';

        for (const [candidate, folder] of roots) {
          if (folder.uri.toString() === item.toString()) {
            path = candidate;
            break;
          }
        }
      } else if (paths.length > 1) {
        path = await window.showQuickPick(paths, { title: '选择 ChatManager 项目' }) ?? '';
      }

      if (paths.length === 0) {
        void window.showWarningMessage('请先打开可信的本机文件夹，或点击刷新重新连接。');
      } else if (localRoots().has(path)) {
        const folder = this.folders.get(path);

        if (folder) {
          let topic = '';

          if (item instanceof Uri) {
            if (typeof selected === 'string') {
              const [book, session] = selected.split('/');
              topic = idSchema.parse(book);

              if (session) {
                topic += '/' + idSchema.parse(session);
              }
            }
          }

          folder.open(topic);
        }
      }
    }
  }

  public reportBuffers() {

    for (const folder of this.folders.values()) {
      void folder.reportBuffers().catch(this.report.bind(this));
    }
  }

  public sync() {

    this.removeClosedFolders(localRoots());
    this.cycle = this.cycle.then(this.syncFolders.bind(this)).catch(this.report.bind(this));
    return this.cycle;
  }

  public dispose() {

    if (this.bDisposed) {
      return;
    }

    clearInterval(this.timer);
    this.removeClosedFolders(new Map());
    this.events.dispose();
    this.bDisposed = true;
  }

  private removeClosedFolders(roots: Map<string, WorkspaceFolder>) {

    for (const [path, folder] of this.folders) {
      if (roots.has(path)) {
        if (folder.channel.connected) {
          continue;
        }
      }

      this.folders.delete(path);
      folder.close();
      this.events.fire();
    }
  }

  private async syncFolders() {

    for (const path of localRoots().keys()) {
      if (this.bDisposed) {
        break;
      }

      if (!this.folders.has(path)) {
        await this.connect(path).catch(this.report.bind(this));
      }
    }
  }

  private async pickFolder() {

    const paths = [...localRoots().keys()];
    let path = paths[0];

    if (paths.length > 1) {
      path = await window.showQuickPick(paths, { title: '选择要切换项目的工作区目录' }) ?? '';
    }

    if (path) {
      await this.connect(path, true);
    }
  }

  private async selectWorkspace(channel: Channel, path: string, bChoose: boolean) {

    const { projects } = await channel.request({ op: 'workspaceChoices', path });
    const key = 'chatmanager.project:' + path;
    const saved = this.context.workspaceState.get<string>(key, '');
    let selected = projects.find(sameProject.bind(null, saved));
    let view;

    if (projects.length === 0) {
      view = await channel.request({ op: 'workspace', path });
    } else {
      if (projects.length === 1) {
        [selected] = projects;
      } else if (bChoose || !selected) {
        const choice = await window.showQuickPick(projects.map(projectOption), {
          title: '选择 ChatManager 项目 · ' + path,
        });

        if (choice) {
          selected = choice.project;
        } else {
          selected = undefined;
        }
      }

      if (selected) {
        if (localRoots().has(path)) {
          view = await channel.request({ op: 'workspace', path, project: selected.id });
        }
      }
    }

    if (view) {
      if (!view.current) {
        throw new Error('后台没有返回项目。');
      }

      await this.context.workspaceState.update(key, view.current.project.id);
    }

    return view;
  }

  private async connect(path: string, bChoose = false) {

    const channel = await Channel.open(EDITOR, __dirname, 'node');

    try {
      const view = await this.selectWorkspace(channel, path, bChoose);

      if (!view || !view.current) {
        channel.close();
      } else if (this.bDisposed) {
        channel.close();
      } else if (!localRoots().has(path)) {
        channel.close();
      } else {
        const folder = new Folder(channel, view.current, this.events.fire.bind(this.events));
        await folder.reportBuffers();

        const previous = this.folders.get(path);

        if (previous) {
          previous.close();
        }

        this.folders.set(path, folder);
        this.events.fire();
      }
    } catch (error) {
      channel.close();
      throw error;
    }
  }

  private async poll() {

    if (!this.bPolling) {
      this.bPolling = true;

      try {
        for (const folder of this.folders.values()) {
          await folder.refresh();
        }
      } catch {
        await this.sync();
      } finally {
        this.bPolling = false;
      }
    }
  }

  private report(error: unknown) {

    void window.showErrorMessage(`ChatManager · ${errorText(error)}`);
  }
}

function stageIcon(stage: string, bEnabled: boolean) {

  let icon = 'comment-discussion';

  if (!bEnabled) {
    icon = 'circle-slash';
  } else if (stage === '计划') {
    icon = 'checklist';
  } else if (stage === '执行') {
    icon = 'play-circle';
  }

  return icon;
}

export async function activate(context: ExtensionContext) {

  const tree = new ProjectTree(context);
  context.subscriptions.push(
    tree,
    window.registerTreeDataProvider('chatmanager.projects', tree),
    workspace.onDidChangeWorkspaceFolders(tree.sync.bind(tree)),
    workspace.onDidChangeTextDocument(tree.reportBuffers.bind(tree)),
    workspace.onDidCloseTextDocument(tree.reportBuffers.bind(tree)),
    workspace.onDidSaveTextDocument(tree.reportBuffers.bind(tree)),
    commands.registerCommand('chatmanager.open', tree.open.bind(tree)),
    commands.registerCommand('chatmanager.refresh', tree.sync.bind(tree)),
    commands.registerCommand('chatmanager.switchProject', tree.switchProject.bind(tree)),
  );
  await tree.sync();
}
