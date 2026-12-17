import type { CliBinding, CliOptions } from './cli.js';
import type { Execution, TaskSnapshot } from './contracts.js';

export function canMessageLead(task: TaskSnapshot): boolean {

    const available = ['ready', 'running', 'execution_failed', 'execution_interrupted', 'awaiting_review', 'completed'];
    let bAvailable = false;

    if (available.includes(task.status ?? '')) {
        const lead = (task.bindings ?? [])[0];

        if (lead) {
            bAvailable = lead.verification.bPassed;
        }
    }

    return bAvailable;
}

export function canChangeRole(task: TaskSnapshot): boolean {

    const team = task.bindings ?? [];
    let bAllowed = false;

    if (team.length > 1) {
        if (task.status === 'ready') {
            bAllowed = true;
        } else if (['running', 'execution_failed', 'execution_interrupted', 'awaiting_review'].includes(task.status ?? '')) {
            if (task.execution) {
                bAllowed = ['plan', 'plan_review', 'code', 'code_review'].includes(task.execution.stage);
            }
        }
    }

    return bAllowed;
}

export function withMemberRole(binding: CliBinding, bExecutor: boolean): CliBinding {

    const next = { ...binding };

    if (bExecutor) {
        next.bExecutor = true;
    } else {
        delete next.bExecutor;
    }

    return next;
}

export function canReplan(task: TaskSnapshot): boolean {

    const state = task.execution;
    let bAllowed = false;

    if (task.status === 'running') {
        if (state) {
            if (!state.appliedFiles) {
                if (!state.repairRound) {
                    bAllowed = ['plan', 'plan_review', 'code', 'code_review'].includes(state.stage);
                }
            }
        }
    }

    return bAllowed;
}

export function roleName(index: number, binding: CliOptions): string {

    let role = '主Agent';

    if (index > 0) {
        role = binding.bExecutor ? '执行' + index : '复审' + index;
    }

    return role;
}

export function executorMembers(team: CliBinding[]): number[] {

    const members: number[] = [];

    for (let index = 1; index < team.length; index++) {
        if (team[index].bExecutor) {
            members.push(index);
        }
    }

    return members;
}

export function reviewerMembers(team: CliBinding[]): number[] {

    const members: number[] = [];

    for (let index = 1; index < team.length; index++) {
        if (!team[index].bExecutor) {
            members.push(index);
        }
    }

    if (!members.length) {
        members.push(0);
    }

    return members;
}

// 旧任务在创建时已按 CLI 和模型去重。新加入的成员即使使用同一模型也拥有独立身份。
export function agentKey(binding: CliBinding): string {

    const { config, verification } = binding;

    return binding.agentId ?? JSON.stringify([config.id, verification.provider, verification.model]);
}

export const maxParallelMembers = 4;

// 旧快照按选择顺序串行复审。新回执携带成员下标，可乱序返回。
export function pendingMembers(state: Execution, team: CliBinding[]): number[] {

    const members: number[] = [];
    const reviewers = reviewerMembers(team);
    const finished = new Set<number>();

    for (const [index, review] of state.reviews.entries()) {
        finished.add(review.member ?? reviewers[index]);
    }

    for (const member of reviewers) {
        if (!finished.has(member)) {
            members.push(member);
        }
    }

    return members;
}

export function scheduledTurns(state: Execution, team: CliBinding[]): number[] {

    let members = [0];

    if (state.stage === 'plan_review' || state.stage === 'code_review') {
        members = pendingMembers(state, team);
    } else if (state.stage === 'code') {
        const finished = new Set<number>();
        const pending: number[] = [];

        for (const contribution of state.contributions ?? []) {
            finished.add(contribution.member);
        }

        for (const assignment of state.assignments ?? []) {
            if (!finished.has(assignment.member)) {
                pending.push(assignment.member);
            }
        }

        if (pending.length) {
            members = pending;
        }
    }

    return members;
}
