import { agentKey, maxParallelMembers, pendingMembers } from './agents.js';
import { agentName, type CliBinding } from './cli.js';
import type { Execution, LiveOutput, TaskSnapshot } from './contracts.js';

export interface MemberState {
    id: string;

    index: number;

    name: string;

    status: string;

    binding?: CliBinding;
}

// 服务刚连接或仍是旧版本时，按调度器的派工顺序显示本轮成员。
function scheduledMembers(state: Execution, members: MemberState[]): string[] {

    const ids: string[] = [];

    if (state.stage === 'plan' || state.stage === 'code') {
        if (members[0]) {
            ids.push(members[0].id);
        }
    } else if (state.stage === 'plan_review' || state.stage === 'code_review') {
        const pending = pendingMembers(state, members.length);

        for (const index of pending.slice(0, maxParallelMembers)) {
            ids.push(members[index].id);
        }
    }

    return ids;
}

// 定向对话可以与任务并行。只有服务仍在等待的请求才算忙碌，旧派工记录不代表当前仍在运行。
function dialogueErrors(task: TaskSnapshot): Set<string> {

    const failures = new Set<string>();

    for (const event of task.events) {
        for (const item of event.messages ?? []) {
            if (!item.agentId) {
                continue;
            }

            if (item.role === 'agent') {
                failures.delete(item.agentId);
            } else if (item.role === 'system') {
                if (item.requestId) {
                    if (item.bCancelled) {
                        failures.delete(item.agentId);
                    } else {
                        failures.add(item.agentId);
                    }
                }
            }
        }
    }

    return failures;
}

export function taskMembers(task: TaskSnapshot): MemberState[] {

    const members: MemberState[] = [];
    const choices = task.choices ?? [];
    const bindings = task.bindings ?? [];
    let count = bindings.length;

    // 重试验证时，上一轮留下的回执不能覆盖本轮尚未检查的选择。
    if (['preparing', 'failed', 'interrupted'].includes(task.status ?? '')) {
        if (task.preparation) {
            count = Math.min(count, task.preparation.completed);
        }
    }

    for (let index = 0; index < count; index++) {
        const binding = bindings[index];
        const { config, verification } = binding;
        const name = agentName(config, verification) || verification.model;
        const status = verification.bPassed ? 'idle' : 'error';
        members.push({ id: agentKey(binding), name, index, status, binding });
    }

    if (!task.execution) {
        for (let index = members.length; index < choices.length; index++) {
            const { id, provider, model, agentName: label } = choices[index];
            members.push({ id: JSON.stringify([id, provider, model]), name: label || model, index, status: 'idle' });
        }

        if (task.status === 'preparing') {
            const completed = task.preparation ? task.preparation.completed : count;
            const current = members[completed];

            if (current) {
                current.status = 'busy';
            }
        }
    }

    return members;
}

export function memberStates(task: TaskSnapshot, output?: LiveOutput): MemberState[] {

    const members = taskMembers(task);
    const errors = dialogueErrors(task);
    const { execution } = task;
    let busy: string[] = [];
    let failed: string[] = [];

    if (execution) {
        if (task.status === 'running') {
            let live: Partial<LiveOutput> = {};

            if (output) {
                if (output.sequence === task.sequence) {
                    live = output;
                }
            }

            busy = live.busyAgentIds ?? scheduledMembers(execution, members);
            failed = live.failedAgentIds ?? [];
        } else if (task.status === 'execution_failed') {
            failed = execution.failedAgentIds ?? [];
        }
    }

    const chatting = task.chattingAgentIds ?? [];

    for (const member of members) {
        if (failed.includes(member.id)) {
            member.status = 'error';
        } else if (busy.includes(member.id) || chatting.includes(member.id)) {
            member.status = 'busy';
        } else if (errors.has(member.id)) {
            member.status = 'error';
        }
    }

    return members;
}
