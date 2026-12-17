import { randomUUID } from 'node:crypto';
import { agentKey, executorMembers, reviewerMembers, roleName, withMemberRole } from '../shared/agents.js';
import { describeAgent, type CliBinding } from '../shared/cli.js';
import type { AgentUpdate, ChatMessage, Execution, TaskSnapshot } from '../shared/contracts.js';
import { Problem } from './problem.js';
import { checkpoint, dispatchMessage, isReview, pendingMembers, settleReview } from './workflow.js';

export interface AgentCommand {
    action: string;

    member: number;

    text: string;

    replacement?: CliBinding;

    bExecutor?: boolean;
}

export interface TeamChange {
    update: AgentUpdate;

    messages: ChatMessage[];

    affected: string[];

    bReset: boolean;
}

export function nameOf(binding: CliBinding, index: number): string {

    const role = roleName(index, binding);

    return role + ' · ' + describeAgent(binding.config, binding.verification);
}

export function roleMessages(binding: CliBinding, member: number, bExecutor: boolean, detail: string): ChatMessage[] {

    const name = nameOf(binding, member);
    const target = bExecutor ? '执行' : '复审';
    const text = name + ' 已改为' + target + '成员。' + detail;

    return [
        { role: 'user', text: '@' + name + '\n改为' + target + '成员', agentId: agentKey(binding) },
        { role: 'system', text }
    ];
}

export function requireStage(task: TaskSnapshot): void {

    const allowed = ['running', 'execution_failed', 'execution_interrupted', 'awaiting_review'];

    if (!allowed.includes(task.status ?? '')) {
        throw new Problem(409, '只能在任务执行中或暂停时调整成员和下达指令。');
    }

    if (!['plan', 'plan_review', 'code', 'code_review'].includes(checkpoint(task).stage)) {
        throw new Problem(409, '已进入项目写入或检查阶段，不能调整模型。');
    }
}

function reviseReviews(state: Execution, index: number, size: number, bRemove: boolean): void {

    const retained = [];
    const start = size === 1 ? 0 : 1;

    for (const [position, review] of state.reviews.entries()) {
        let member = review.member ?? position + start;

        if (member === index) {
            continue;
        }

        if (bRemove) {
            if (member > index) {
                member--;
            }
        }

        retained.push({ ...review, member });
    }

    state.reviews = retained;
}

function changeAssignment(command: AgentCommand, team: CliBinding[], state: Execution): string {

    const { action, member, text, replacement } = command;
    const key = agentKey(team[member]);
    const instructions = state.memberInstructions ?? {};
    let result = '';

    if (action === 'role') {
        if (member === 0) {
            throw new Problem(400, '主 Agent 的角色固定。');
        }

        if (typeof command.bExecutor !== 'boolean') {
            throw new Problem(400, '缺少成员角色。');
        }

        team[member] = withMemberRole(team[member], command.bExecutor);

        if (reviewerMembers(team)[0] === 0) {
            result = '由主 Agent 另开独立会话复审。';
        } else if (!executorMembers(team).length) {
            result = '由主 Agent 兼任执行。';
        }
    } else if (action === 'instruct') {
        instructions[key] = [...(instructions[key] ?? []), text];

        if (Object.values(instructions).flat().join('\n').length > 50000) {
            throw new Problem(400, '成员指令合计超过 50,000 字，请先整理需求。');
        }

        state.memberInstructions = instructions;
        result = '已下达指令。';

        if (member > 0) {
            if (team[member].bExecutor) {
                result = '已记录指令，该成员将在执行时收到。';
            } else if (!isReview(state)) {
                result = '已记录指令，该成员将在下一次复审时收到。';
            }
        }
    } else {
        delete instructions[key];

        if (member === 0) {
            state.authorSession = '';
        }

        if (action === 'replace') {
            if (!replacement) {
                throw new Problem(400, '请选择替换模型。');
            }

            const next = withMemberRole(replacement, team[member].bExecutor === true);
            team[member] = { ...next, agentId: randomUUID() };
            result = '已替换为 ' + nameOf(team[member], member) + '，使用独立新会话。';
        } else if (action === 'remove') {
            if (member === 0) {
                throw new Problem(409, '主办负责推进任务，请中断任务或直接替换主办。');
            }

            team.splice(member, 1);
            result = '已移除该成员。';

            if (reviewerMembers(team)[0] === 0) {
                result += '后续复审由主办另开独立会话完成。';
            }
        } else {
            throw new Problem(400, '未知的成员操作。');
        }
    }

    return result;
}

export function changeTeam(task: TaskSnapshot, command: AgentCommand): TeamChange {

    requireStage(task);
    const state = checkpoint(task);
    const team = [...(task.bindings ?? [])];
    const { member, action, text } = command;
    const previous = team[member];

    if (!previous) {
        throw new Problem(409, '目标成员已变化，请重新选择。');
    }

    const name = nameOf(previous, member);
    const key = agentKey(previous);
    const affected = [key];
    const bRunning = task.status === 'running';
    const bReview = isReview(state);
    const size = team.length;
    const bSelfReview = reviewerMembers(team)[0] === 0;
    let bReset = false;
    let status = bRunning ? 'running' : 'execution_interrupted';
    let result = changeAssignment(command, team, state);
    let bRedistribute = false;

    if (state.stage === 'code' || state.stage === 'code_review') {
        bRedistribute = action === 'role';

        if (previous.bExecutor) {
            bRedistribute = true;
        }

        if (state.stage === 'code') {
            if (executorMembers(team).length) {
                // 移除成员会改变后续分工的成员序号，旧分工和在途回执均失效。
                if (member === 0) {
                    bRedistribute = true;
                } else if (action === 'remove') {
                    bRedistribute = true;
                }
            }
        }
    }

    if (bRedistribute) {
        delete state.assignments;
        delete state.contributions;
        delete state.reviewSources;

        if (action === 'role') {
            state.reviews = [];
            state.changes = [];
            state.result = '';
        }

        state.stage = 'code';
        bReset = true;
        result += '本轮执行分工已重置，主 Agent 将重新安排执行并送审。';
    } else if (bReview) {
        let bRevise = false;

        if (member === 0) {
            bRevise = action === 'instruct';
        }

        if (bRevise) {
            // 主办改稿使整份候选失效。保留收到的意见交给主办，重新出稿后再复审。
            delete state.reviewSources;
            state.stage = state.stage === 'plan_review' ? 'plan' : 'code';
            bReset = true;
        } else {
            if (bSelfReview !== (reviewerMembers(team)[0] === 0)) {
                // 独立自审和指定成员复审不能混用回执，也不能让旧自审在新复审组内计票。
                state.reviews = [];
                bReset = true;
            } else {
                reviseReviews(state, member, size, action === 'remove');
            }

            if (pendingMembers(state, team).length === 0) {
                if (bRunning) {
                    status = settleReview(state, team.length, executorMembers(team).length);
                } else {
                    // 暂停时移除最后一位待审成员也不自动采纳或写入项目。
                    status = 'awaiting_review';
                }
            }
        }
    }

    if (status === 'running') {
        state.message = dispatchMessage(state, team);
    } else if (status === 'execution_interrupted') {
        state.message = '已保存调整。点击「继续执行」从当前步骤继续。';
    } else if (status === 'awaiting_review') {
        state.message = '已更新成员，请核对候选和现有复审意见后决定。';
    }

    let messages: ChatMessage[];

    if (action === 'role') {
        messages = roleMessages(previous, member, command.bExecutor === true, result);
    } else {
        const operation = action === 'remove' ? '移除成员' : '替换模型';
        const content = text || operation;
        messages = [
            { role: 'user', text: content.startsWith('@') ? content : '@' + name + '\n' + content, agentId: key },
            { role: 'system', text: name + ' · ' + result }
        ];
    }

    if (bRunning) {
        const role = status === 'running' ? 'dispatch' : 'system';
        messages.push({ role, text: state.message });
    }

    return { update: { status, execution: state, bindings: team }, messages, affected, bReset };
}
