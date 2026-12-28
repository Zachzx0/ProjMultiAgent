import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  DESKTOP, EDITOR, parseDesktopCommand, directorySchema, editSchema, idSchema, type Project, type View,
} from '../../../packages/chatmanager/protocol';
import type { WorkspaceStore } from './store';
import { Notebook } from './notebook';
import { bufferSchema } from '../../../packages/chatmanager/work';
import { NativeProvider, type Provider } from './provider';
import { Runtime } from './runtime';
import { pendingCount } from './lifecycle';

const workspace = z.strictObject({
  op: z.enum(['workspace', 'workspaceChoices']), path: directorySchema, project: idSchema.optional(),
});

function matchesProject(id: string, project: Project) {

  return id === project.id;
}

interface Presence {
  previousBinding?: string;

  host: string;

  notebook: Notebook;

  project: Project;

  binding: string;
}

export class Projects {
  private readonly database: WorkspaceStore;

  private readonly instance = randomUUID();

  private readonly clients = new Map<string, Presence>();

  private readonly runtime: Runtime;

  public constructor(database: WorkspaceStore, provider: Provider = new NativeProvider()) {

    this.database = database;
    this.runtime = new Runtime(database, provider);
  }

  public handle(connection: string, host: string, input: unknown): View {

    const reply: View = { instance: this.instance, pid: process.pid, projects: [] };
    const registration = workspace.safeParse(input);

    if (registration.success) {
      if (host !== EDITOR) {
        throw new Error('仅允许 VS Code 扩展登记本窗口目录。');
      }

      const { op, path, project } = registration.data;

      if (op === 'workspaceChoices') {
        reply.projects = this.database.matching(path);
      } else if (project) {
        const selected = this.database.matching(path).find(matchesProject.bind(null, project));

        if (!selected) {
          throw new Error('项目已不属于当前工作区，请重新选择。');
        }

        this.join(connection, host, selected);
      } else {
        this.join(connection, host, this.database.open(path, false));
      }
    } else {
      this.command(connection, host, input, reply);
    }

    const current = this.clients.get(connection);

    // 查询只返回专属结果，避免附带整个用户视图。
    if (!reply.lookup) {
      if (current) {
        const { project, binding } = current;
        const count = this.count(project.id);
        const agents = this.runtime.snapshot();
        reply.current = { project, binding, agents, library: current.notebook.snapshot(), ...count, ...this.database.read(project.id) };
      } else if (host === DESKTOP) {
        reply.projects = this.catalog();
      }
    }

    return reply;
  }

  public onProgress(listener: () => void) {

    this.runtime.onProgress(listener);
  }

  public hasPendingWork() {

    return this.runtime.hasPendingWork();
  }

  public leave(connection: string, reason: string) {

    const presence = this.clients.get(connection);

    if (presence) {
      presence.notebook.close();
      this.clients.delete(connection);
      this.runtime.reservations.leave(connection);
      this.runtime.progress();
      const { editors, desktops } = this.count(presence.project.id);
      const total = editors + desktops;
      let note = `${presence.host} 已离开，仍有 ${total} 个客户端在线`;

      if (total === 0) {
        note = `最后一端已断开 · ${reason} · 后台继续处理任务`;
      }

      const time = new Date().toLocaleString('zh-CN', { hour12: false });
      this.database.transition(presence.project.id, `${time} · ${note}`);
    }
  }

  private command(connection: string, host: string, input: unknown, reply: View) {

    const command = parseDesktopCommand(input);
    const current = this.clients.get(connection);

    if (['catalog', 'choose', 'grant', 'createProject'].includes(String(command.op))) {
      if (host !== DESKTOP) {
        throw new Error('编辑器只能使用当前工作区目录。');
      }

      if (current) {
        throw new Error('请先离开原项目。');
      }

      if (command.op === 'createProject') {
        const project = this.database.create(String(command.name), String(command.path), command.bNewFolder === true);
        this.join(connection, host, project);
      } else if (command.op === 'grant') {
        const selected = String(command.project ?? '');
        this.join(connection, host, this.database.open(String(command.path), true, selected));
      } else if (command.op === 'choose') {
        this.join(connection, host, this.database.approved(String(command.project)));
      }
    } else {
      if (!current) {
        throw new Error('项目已断开，请重新连接。');
      }

      if (current.binding !== command.binding) {
        if (command.op !== 'read') {
          throw new Error('此操作来自已失效的项目连接。');
        }

        if (current.previousBinding !== command.binding) {
          throw new Error('此操作来自已失效的项目连接。');
        }
      }

      if (command.op === 'leave') {
        this.leave(connection, '切换项目');
      } else if (command.op === 'upgradeProject') {
        if (host !== DESKTOP) {
          throw new Error('请在 Codex 中升级独立项目。');
        }

        const project = this.database.upgrade(current.project.id, String(command.path), command.bNewFolder === true);
        this.rebindProject(project);
      } else {
        this.database.checkProject(current.project.id);

        if (command.op === 'theme') {
          this.database.library.saveTheme(String(command.value));
        } else if (command.op === 'probe') {
          this.runtime.catalog.probe(String(command.tool));
        } else if (command.op === 'defaults') {
          this.runtime.catalog.setDefault(current.project.id, command);
          reply.receipt = String(command.id);
        } else if (command.op === 'buffers') {
          if (host !== EDITOR) {
            throw new Error('仅编辑器可登记未保存文件。');
          }

          this.runtime.reservations.updateBuffers(connection, bufferSchema.parse(command).paths);
        } else if (['focus', 'draft', 'change', 'query', 'context', 'project'].includes(String(command.op))) {
          current.notebook.handle(command, host, reply);

          if (command.op === 'change') {
            this.runtime.progress();
          }
        } else if (command.op !== 'read') {
          reply.receipt = this.database.record(current.project.id, host, editSchema.parse(command));
        }
      }
    }
  }

  private rebindProject(project: Project) {

    for (const presence of this.clients.values()) {
      if (presence.project.id === project.id) {
        presence.notebook.close();
        presence.notebook = new Notebook(this.database.library, project, this.runtime.actions, this.runtime.runs);
        presence.project = project;
        presence.previousBinding = presence.binding;
        presence.binding = randomUUID();
      }
    }
  }

  private catalog() {

    const projects = this.database.catalog(this.editorProjects());
    const counts = new Map<string, number>();

    for (const { project, book } of this.database.library.allBooks()) {
      counts.set(project, (counts.get(project) ?? 0) + pendingCount(book));
    }

    for (const project of projects) {
      project.pendingCount = counts.get(project.id) ?? 0;
    }

    return projects;
  }

  private editorProjects() {

    const active = new Set<string>();

    for (const client of this.clients.values()) {
      if (client.host === EDITOR) {
        active.add(client.project.id);
      }
    }

    return active;
  }

  private join(connection: string, host: string, project: Project) {

    if (this.clients.has(connection)) {
      throw new Error('不能在同一连接上替换项目。');
    }

    const notebook = new Notebook(this.database.library, project, this.runtime.actions, this.runtime.runs);
    this.clients.set(connection, { project, host, notebook, binding: randomUUID() });
  }

  private count(project: string) {

    let editors = 0;
    let desktops = 0;

    for (const client of this.clients.values()) {
      if (client.project.id === project) {
        if (client.host === EDITOR) {
          editors += 1;
        } else {
          desktops += 1;
        }
      }
    }

    return { editors, desktops };
  }
}
