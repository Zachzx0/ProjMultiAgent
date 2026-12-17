import { createHash } from 'node:crypto';
import { Problem } from '../../../agent-workbench/server/problem';
import type { WorkbenchRuntime } from '../../../agent-workbench/server/runtime';
import type { TaskSnapshot } from '@workbench/contracts';

interface BoardItem {
    id: string;

    revision: number;

    status: string;

    subject: string;

    description: string;

    ownerId?: string;
}

interface Agent {
    id: string;
}

export interface Teams {
    isEnabled(agent: Agent): boolean;

    getTask(agent: Agent, id: string): BoardItem;

    createTask(agent: Agent, fields: object, signal: AbortSignal): Promise<BoardItem>;

    updateTask(agent: Agent, fields: object, signal: AbortSignal): Promise<BoardItem>;
}

export interface TeamServices {
    agents?: Pick<ReadonlyMap<string, Agent>, 'get'>;

    agentTeams?: Teams;
}

interface TeamHost {
    get<K extends keyof TeamServices>(name: K): TeamServices[K];
}

interface Shared {
    id: string;

    revision: number;
}

interface Shares extends Pick<ReadonlyMap<string, Shared>, 'get'> {
    put(key: string, value: Shared): Promise<void>;
}

interface Binding {
    key: string;

    sessionId: string;

    taskId: string;
}

const states = new Map([
    ['ready', '待执行'], ['preparing', '验证中'], ['running', '执行中'], ['completed', '已完成'],
    ['awaiting_review', '待人工复审'], ['interrupted', '验证中断'], ['execution_interrupted', '执行中断'],
    ['failed', '验证失败'], ['execution_failed', '执行失败'], ['draft', '草稿']
]);

function describe(task: TaskSnapshot): string {

    let progress = states.get(task.status ?? '') ?? '已保存';

    if (task.execution && task.status === 'running') {
        progress += ' · ' + task.execution.stage + ' · 第 ' + task.execution.round + ' 轮';
    }

    return 'Agent Workbench · ' + task.id + '\n' + progress;
}

// Explicitly shared tasks only. The native board mirrors work and never dispatches it.
export class TeamBoard {
    private readonly active = new Map<string, Binding>();

    private readonly queue = new Map<string, Promise<Shared>>();

    private disconnect?: () => void;

    public constructor(
        private readonly ctx: TeamHost,
        private readonly runtime: WorkbenchRuntime,
        private readonly shares: Shares,
        private readonly signal: AbortSignal
    ) {

    }

    public restore(sessionId: string, ids: string[]): void {

        for (const taskId of ids) {
            const key = this.key(sessionId, taskId);

            if (!this.active.has(key) && this.shares.get(key)) {
                this.follow({ key, taskId, sessionId });
                this.refresh({ key, taskId, sessionId });
            }
        }
    }

    public async share(sessionId: string, taskId: string): Promise<Shared> {

        const key = this.key(sessionId, taskId);
        const binding = { key, sessionId, taskId };
        const value = await this.schedule(binding);
        this.signal.throwIfAborted();
        this.follow(binding);
        this.refresh(binding);

        return value;
    }

    public async close(): Promise<void> {

        if (this.disconnect) {
            this.disconnect();
        }

        this.active.clear();
        await Promise.allSettled(this.queue.values());
    }

    private key(sessionId: string, taskId: string): string {

        return createHash('sha256').update(taskId).update(sessionId).digest('hex');
    }

    private follow(binding: Binding): void {

        this.active.set(binding.key, binding);

        if (!this.disconnect) {
            this.disconnect = this.runtime.subscribe('/api/events', this.changed.bind(this));
        }
    }

    private changed(event: string, data: unknown): void {

        if (event === 'change' && data && typeof data === 'object' && 'id' in data) {
            for (const entry of this.active.values()) {
                if (data.id === entry.taskId) {
                    this.refresh(entry);
                }
            }
        }
    }

    private refresh(entry: Binding): void {

        const operation = this.schedule(entry);
        void operation.catch(this.active.delete.bind(this.active, entry.key));
    }

    private async schedule(entry: Binding): Promise<Shared> {

        this.signal.throwIfAborted();
        const previous = this.queue.get(entry.key);
        const run = this.sync.bind(this, entry);
        const operation = previous ? previous.then(run, run) : run();
        this.queue.set(entry.key, operation);
        let shared: Shared;

        try {
            shared = await operation;
        } catch (error) {
            if (error instanceof Problem) {
                throw error;
            }

            throw new Problem(409, '共享任务已变更或连接不可用，请核对原生团队任务板。');
        } finally {
            if (this.queue.get(entry.key) === operation) {
                this.queue.delete(entry.key);
            }
        }

        return shared;
    }

    private async sync(entry: Binding): Promise<Shared> {

        const agents = this.ctx.get('agents');
        const teams = this.ctx.get('agentTeams');
        const agent = agents && agents.get(entry.sessionId);

        if (!agent || !teams || !teams.isEnabled(agent)) {
            throw new Problem(409, '请先打开原生会话并启用智能体团队协作，然后重试同步。');
        }

        const reply = await this.runtime.request('GET', '/api/tasks/' + entry.taskId, {}, this.signal);
        const task = reply.body as TaskSnapshot;
        const subject = ('[Workbench] ' + (task.title || task.id)).slice(0, 200);
        const description = describe(task);
        const previous = this.shares.get(entry.key);
        let item: BoardItem;

        if (previous) {
            item = teams.getTask(agent, previous.id);

            if (    item.revision !== previous.revision
                ||  item.status === 'deleted'
                ||  (item.ownerId && item.ownerId !== agent.id)) {
                throw new Problem(409, '共享任务已被手动修改。工作台已停止同步，保留团队的修改。');
            }
        } else {
            item = await teams.createTask(agent, { subject, description }, this.signal);
            await this.remember(entry.key, item);
        }

        if (item.status === 'completed' && task.status !== 'completed') {
            item = await this.transition(teams, agent, entry.key, item, { action: 'reopen' });
        }

        if (item.subject !== subject || item.description !== description) {
            item = await this.transition(teams, agent, entry.key, item, { action: 'edit', subject, description });
        }

        if (item.status === 'pending') {
            item = await this.transition(teams, agent, entry.key, item, { action: 'claim' });
        }

        if (item.status === 'in_progress' && task.status === 'completed') {
            item = await this.transition(teams, agent, entry.key, item, { action: 'complete' });
        }

        return { id: item.id, revision: item.revision };
    }

    private async transition(teams: Teams, agent: Agent, key: string, item: BoardItem, fields: object): Promise<BoardItem> {

        const request = { ...fields, taskId: item.id, expectedRevision: item.revision };
        const next = await teams.updateTask(agent, request, this.signal);
        await this.remember(key, next);

        return next;
    }

    private remember(key: string, item: BoardItem): Promise<void> {

        return this.shares.put(key, { id: item.id, revision: item.revision });
    }
}
