import { randomUUID } from 'node:crypto';
import { agentKey } from '../shared/agents.js';
import type { CliBinding } from '../shared/cli.js';
import type { ChatMessage, TaskSnapshot } from '../shared/contracts.js';
import { failureMessage } from './cli/assessment.js';
import { readChoices, type CliService } from './cli/service.js';
import { askAgent } from './dialogue.js';
import type { ChangeFeed } from './events.js';
import { TaskExecution, type Job } from './execution.js';
import { expectedSequence, noteInput } from './input.js';
import { Problem } from './problem.js';
import type { WorkbenchStore } from './store.js';
import { changeTeam, nameOf, requireStage, type AgentCommand, type TeamChange } from './team.js';
import { prepareBaseline } from './versioning.js';

type Fields = Record<string, unknown>;

function readCommand(fields: Fields, task: TaskSnapshot): AgentCommand {

    if (fields.confirmed !== true) {
        throw new Problem(400, '请先确认目标成员和操作。');
    }

    const { action, member } = fields;

    if (typeof action !== 'string') {
        throw new Problem(400, '请选择成员操作。');
    }

    if (!['chat', 'instruct', 'remove', 'replace'].includes(action)) {
        throw new Problem(400, '未知的成员操作。');
    }

    const team = task.bindings ?? [];

    if (typeof member !== 'number') {
        throw new Problem(400, '请选择成员。');
    }

    if (!Number.isSafeInteger(member)) {
        throw new Problem(400, '成员序号无效。');
    }

    if (member < 0 || member >= team.length) {
        throw new Problem(400, '找不到指定的成员。');
    }

    if (!team[member].verification.bPassed) {
        throw new Problem(409, '请先完成成员验证。');
    }

    let text = '';

    if (fields.text !== undefined) {
        text = noteInput(fields).text.trim();
    }

    if (action === 'chat' || action === 'instruct') {
        if (!text) {
            throw new Problem(400, '请输入要发送的内容。');
        }
    }

    if (action !== 'chat') {
        requireStage(task);
    }

    return { action, member, text };
}

function chatKey(id: string, binding: CliBinding): string {

    return id + '/' + agentKey(binding);
}

interface Dialogue {
    task: TaskSnapshot;

    binding: CliBinding;

    command: AgentCommand;

    requestId: string;

    signal: AbortSignal;
}

export class AgentActions {
    private readonly pending = new Map<string, AbortController>();

    public constructor(
        private readonly store: WorkbenchStore,
        private readonly cli: CliService,
        private readonly savedRoot: string,
        private readonly jobs: Map<string, Job>,
        private readonly feed: ChangeFeed,
        private readonly lifetime: AbortSignal
    ) {

    }

    public get bChatting(): boolean {

        return this.pending.size > 0;
    }

    // 单独提问可以与执行并行。只在返回快照时补充当前进程仍在等待的成员。
    public withActivity(task: TaskSnapshot): TaskSnapshot {

        const chattingAgentIds: string[] = [];

        for (const binding of task.bindings ?? []) {
            const controller = this.pending.get(chatKey(task.id, binding));

            if (controller) {
                if (!controller.signal.aborted) {
                    chattingAgentIds.push(agentKey(binding));
                }
            }
        }

        return chattingAgentIds.length ? { ...task, chattingAgentIds } : task;
    }

    private save(task: TaskSnapshot, messages: ChatMessage[], change?: TeamChange): TaskSnapshot {

        const job = this.jobs.get(task.id);

        if (task.status === 'running') {
            if (!(job instanceof TaskExecution)) {
                throw new Problem(409, '任务正在恢复，请刷新后重试。');
            }

            if (change) {
                job.checkRunning(task.sequence);
            } else if (job.snapshot.sequence !== task.sequence) {
                throw new Problem(409, '任务进度已更新，请重新确认。');
            }
        }

        let update;

        if (change) {
            update = change.update;
        }

        const next = this.store.agentEvent(task.id, task.sequence, messages, update);

        if (job instanceof TaskExecution) {
            job.synchronize(next, change);
        }

        this.feed.taskChanged(next);

        return next;
    }

    private async respond(input: Dialogue): Promise<void> {

        const { task, binding, command, requestId, signal } = input;
        const key = chatKey(task.id, binding);
        let reply: ChatMessage;

        try {
            const verified = await this.cli.prepareBinding(binding, signal);
            reply = await askAgent(task, verified, command.member, command.text, requestId, this.savedRoot, signal);
            signal.throwIfAborted();
            this.cli.checkBinding(verified);
        } catch (error) {
            const detail = signal.aborted ? '对话已取消。' : failureMessage(error);
            reply = { role: 'system', agentId: agentKey(binding), requestId, text: nameOf(binding, command.member) + ' · ' + detail };

            if (signal.aborted) {
                reply.bCancelled = true;
            }
        }

        try {
            // 与工作流交错时只追加本条消息，不覆盖已经更新的成员和执行进度。
            const current = this.store.get(task.id);
            this.save(current, [reply]);
        } catch {
            console.warn('未能保存定向对话回复。', task.id, requestId);
        } finally {
            this.pending.delete(key);
        }
    }

    private chat(task: TaskSnapshot, command: AgentCommand, binding: CliBinding): TaskSnapshot {

        const key = chatKey(task.id, binding);

        if (this.pending.has(key)) {
            throw new Problem(409, '这位成员正在回复上一条消息，请稍后再发。');
        }

        const requestId = randomUUID();
        const agentId = agentKey(binding);
        const text = '@' + nameOf(binding, command.member) + '\n' + command.text;
        const next = this.save(task, [
            { role: 'user', text, requestId, agentId },
            { role: 'dispatch', text: '已发给 ' + nameOf(binding, command.member) + '，正在等待回复。', requestId, agentId }
        ]);
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, this.lifetime]);
        this.pending.set(key, controller);
        void this.respond({ task, binding, command, requestId, signal });

        return next;
    }

    private async replacement(fields: Fields, signal: AbortSignal): Promise<CliBinding> {

        const choices = readChoices([fields.choice]);
        let binding: CliBinding;

        if (fields.verifiedOnly === true) {
            binding = this.cli.cachedBinding(choices[0]);
        } else {
            const bindings = await this.cli.bindings(choices, signal);
            binding = bindings[0];
            this.cli.checkBinding(binding);
        }

        return binding;
    }

    public async handle(id: string, fields: Fields, signal: AbortSignal): Promise<TaskSnapshot> {

        const task = this.store.get(id);

        if (task.sequence !== expectedSequence(fields.expectedSequence)) {
            throw new Problem(409, '任务有新进展，请重新确认目标成员。');
        }

        const command = readCommand(fields, task);
        const { action, member } = command;
        const binding = (task.bindings ?? [])[member];
        let next: TaskSnapshot;
        const job = this.jobs.get(id);
        let bInterrupt = false;

        if (action === 'remove') {
            bInterrupt = member === 0;
        }

        if (action === 'chat') {
            next = this.chat(task, command, binding);
        } else if (bInterrupt) {
            if (!(job instanceof TaskExecution)) {
                throw new Problem(409, '任务已暂停，可直接替换主办。');
            }

            next = await job.interrupt(task.sequence);
        } else {
            if (action === 'replace') {
                command.replacement = await this.replacement(fields, signal);
                signal.throwIfAborted();
            }

            const change = changeTeam(task, command);
            const { execution, status } = change.update;

            if (status === 'running') {
                if (execution.stage === 'apply') {
                    prepareBaseline(execution, this.savedRoot);
                }
            }

            next = this.save(task, change.messages, change);
        }

        if (action === 'remove' || action === 'replace') {
            const dialogue = this.pending.get(chatKey(id, binding));

            if (dialogue) {
                dialogue.abort();
            }
        }

        return next;
    }
}
