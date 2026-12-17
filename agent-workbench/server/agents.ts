import { randomUUID } from 'node:crypto';
import { agentKey, canChangeRole, canMessageLead, canReplan } from '../shared/agents.js';
import type { CliBinding } from '../shared/cli.js';
import type { ChatMessage, TaskSnapshot } from '../shared/contracts.js';
import { failureMessage } from './cli/assessment.js';
import { readChoices, type CliService } from './cli/service.js';
import { checkSession, requestDialogue } from './dialogue.js';
import type { ChangeFeed } from './events.js';
import { TaskExecution, type Job } from './execution.js';
import { expectedSequence, noteInput } from './input.js';
import { Problem } from './problem.js';
import type { WorkbenchStore } from './store.js';
import { changeTeam, nameOf, requireStage, roleMessages, type AgentCommand, type TeamChange } from './team.js';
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

    if (!['lead', 'chat', 'instruct', 'remove', 'replace', 'role'].includes(action)) {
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

    if (action === 'lead') {
        if (member !== 0) {
            throw new Problem(400, '普通消息只能发给主 Agent。');
        }

        if (!canMessageLead(task)) {
            throw new Problem(409, '当前任务无法与主 Agent 对话。');
        }
    }

    let text = '';

    if (fields.text !== undefined) {
        text = noteInput(fields).text.trim();
    }

    if (['lead', 'chat', 'instruct'].includes(action)) {
        if (!text) {
            throw new Problem(400, '请输入要发送的内容。');
        }
    }

    const command: AgentCommand = { action, member, text };

    if (action === 'role') {
        if (member === 0) {
            throw new Problem(400, '主 Agent 的角色固定，请选择其他成员。');
        }

        if (typeof fields.bExecutor !== 'boolean') {
            throw new Problem(400, '请选择执行或复审角色。');
        }

        if (!canChangeRole(task)) {
            throw new Problem(409, '当前任务阶段不允许修改角色。');
        }

        if (Boolean(team[member].bExecutor) === fields.bExecutor) {
            throw new Problem(409, '成员已是该角色，无需重复修改。');
        }

        command.bExecutor = fields.bExecutor;
    } else if (!['chat', 'lead'].includes(action)) {
        requireStage(task);
    }

    return command;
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

interface LeadDecision {
    job: TaskExecution;

    signal: AbortSignal;
}

function checkLead(input: Dialogue, current: TaskSnapshot): void {

    const lead = (current.bindings ?? [])[0];

    if (!lead) {
        throw new Problem(409, '主 Agent 已离开，已取消对话。');
    }

    if (agentKey(lead) !== agentKey(input.binding)) {
        throw new Problem(409, '主 Agent 已更换，已取消对话。');
    }

    for (const event of current.events.slice(input.task.events.length)) {
        if (event.kind === 'edited') {
            throw new Problem(409, '任务内容已更新，已取消旧对话。');
        }
    }
}

export class AgentActions {
    private readonly pending = new Map<string, AbortController>();

    private readonly replies = new Set<Promise<void>>();

    public constructor(
        private readonly store: WorkbenchStore,
        private readonly cli: CliService,
        private readonly savedRoot: string,
        private readonly jobs: Map<string, Job>,
        private readonly feed: ChangeFeed,
        private readonly lifetime: AbortSignal
    ) {

    }

    public async waitForReplies(): Promise<void> {

        await Promise.allSettled(this.replies);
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

    private async deliver(input: Dialogue, decision?: LeadDecision): Promise<void> {

        const { task, binding, command, requestId } = input;
        let signal = input.signal;

        if (decision) {
            signal = AbortSignal.any([signal, decision.signal]);
        }

        const verified = await this.cli.prepareBinding(binding, signal);
        const bLead = command.action === 'lead';
        const result = await requestDialogue(
            task, verified, command.member, command.text, requestId, signal, bLead, Boolean(decision)
        );

        signal.throwIfAborted();
        this.cli.checkBinding(verified);

        // 用最新进度核对并追加回复。并行执行期间主办或其他对话也可能登记了新会话。
        const current = this.store.get(task.id);
        checkSession(current, result.message.sessionId ?? '');

        if (bLead) {
            checkLead(input, current);
        }

        if (result.bAdjust) {
            if (!decision) {
                throw new Problem(409, '本次仅答疑，未调整任务。');
            }

            if (this.jobs.get(task.id) !== decision.job) {
                throw new Problem(409, '任务已重新启动，未应用旧消息。');
            }

            if (!canReplan(current)) {
                throw new Problem(409, '当前阶段不能调整任务。');
            }

            decision.job.instruct(current.sequence, command.text, result.message, result.context);
        } else {
            this.save(current, [result.message]);
        }
    }

    private async respond(input: Dialogue): Promise<void> {

        const { task, binding, command, requestId, signal } = input;
        const key = chatKey(task.id, binding);
        let decision;

        try {
            if (command.action === 'lead') {
                if (canReplan(task)) {
                    const job = this.jobs.get(task.id);

                    if (!(job instanceof TaskExecution)) {
                        throw new Problem(409, '任务正在恢复，请刷新后重试。');
                    }

                    decision = { job, signal: job.beginLeadDecision() };
                }
            }

            await this.deliver(input, decision);
        } catch (error) {
            let bCancelled = signal.aborted;

            if (decision) {
                if (decision.signal.aborted) {
                    bCancelled = true;
                }
            }

            const detail = bCancelled ? '对话已取消。' : failureMessage(error);
            const reply: ChatMessage = {
                role: 'system', agentId: agentKey(binding), requestId, text: nameOf(binding, command.member) + ' · ' + detail
            };

            if (bCancelled) {
                reply.bCancelled = true;
            }

            try {
                this.save(this.store.get(task.id), [reply]);
            } catch {
                console.warn('未能保存对话失败提示。', task.id, requestId);
            }
        } finally {
            this.pending.delete(key);

            if (decision) {
                decision.job.endLeadDecision(decision.signal);
            }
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
        const reply = this.respond({ task, binding, command, requestId, signal });
        this.replies.add(reply);
        const remove = this.replies.delete.bind(this.replies, reply);
        void reply.then(remove, remove);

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
        let bReadyRole = false;

        if (action === 'remove') {
            bInterrupt = member === 0;
        } else if (action === 'role') {
            bReadyRole = task.status === 'ready';
        }

        if (    action === 'chat'
            ||  action === 'lead') {
            next = this.chat(task, command, binding);
        } else if (bReadyRole) {
            const bExecutor = command.bExecutor === true;
            const messages = roleMessages(binding, member, bExecutor, '任务尚未启动。');
            next = this.store.readyRole(id, task.sequence, member, bExecutor, messages);
            this.feed.taskChanged(next);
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
