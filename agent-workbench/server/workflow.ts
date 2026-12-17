import { executorMembers, pendingMembers, scheduledTurns } from '../shared/agents.js';
import { describeAgent, type CliBinding } from '../shared/cli.js';
import type { ChatMessage, Execution, ProjectChange, Review, Settings, TaskSnapshot } from '../shared/contracts.js';
import {
    canContinueReview, displayStage, reviewFields, reviewKind, reviewPolicy, revisionRequested
} from '../shared/reviews.js';
import { Problem } from './problem.js';
import { checkLabel } from './checks.js';

const stages = new Map([
    ['plan', '制定方案'], ['plan_review', '方案复审'], ['code', '执行方案'],
    ['result_review', '成果复审'], ['code_review', '代码复审'], ['apply', '写入项目'], ['done', '完成'],
    ['build', '编译项目'], ['test', '运行测试']
]);

export function stageTitle(state: Execution): string {

    return stages.get(displayStage(state)) ?? '未知步骤';
}

export function initialExecution(directory: string, settings: Settings): Execution {

    return {
        stage: 'plan', round: 1, message: '', directory, settings,
        plan: '', result: '', changes: [], reviews: [], feedback: '', authorSession: ''
    };
}

export function isReview(state: Execution): boolean {

    return     state.stage === 'plan_review'
           ||  state.stage === 'code_review';
}

export { pendingMembers };

export function setTaskReviewMode(state: Execution, bContinuous: boolean, messages: ChatMessage[]): void {

    const policy = reviewPolicy(state);

    if (!policy.bAvailable) {
        throw new Problem(409, '当前步骤不能更改复审模式。');
    }

    if (policy.bContinuous === bContinuous) {
        throw new Problem(409, '复审模式已更新，请刷新后重试。');
    }

    const kind = reviewKind(state);
    const mode = reviewFields[kind].mode;
    state.settings = { ...state.settings, [mode]: bContinuous };
    const title = stages.get(kind + '_review');
    const setting = bContinuous ? '开启持续模式' : '恢复原轮数上限';
    messages.push({ role: 'user', text: '本任务的' + title + '已' + setting + '，继续执行。' });
}

function executionProgress(state: Execution, team: CliBinding[]): string {

    const lead = team[0];
    let text = '方案已通过，正在执行 · ' + describeAgent(lead.config, lead.verification);

    if (state.reviews.length) {
        text = '已收到修改意见，正在修订成果，完成后会重新送审。';
    }

    if (executorMembers(team).length) {
        if (!state.assignments) {
            text = '主 Agent 正在根据已通过的方案分派任务。';
        } else {
            const pending = scheduledTurns(state, team);
            const total = state.assignments.length;

            if (pending[0] === 0) {
                text = '已收到全部 ' + total + ' 份执行结果，主 Agent 正在整合并核对改动。';
            } else {
                const names: string[] = [];

                for (const index of pending) {
                    names.push(team[index].verification.model);
                }

                text = '执行进度 ' + (total - pending.length) + '/' + total + '，等待 ' + names.join('、') + '。';
            }
        }
    }

    return text;
}

export function dispatchMessage(state: Execution, team: CliBinding[]): string {

    let text = '正在核对文件版本并写入项目。';

    if (    state.stage === 'build'
        ||  state.stage === 'test') {
        text = '正在运行 ' + checkLabel(state) + '。';
    } else if (state.stage !== 'apply') {
        if (!team[0]) {
            throw new Problem(409, '缺少已验证的执行成员。');
        }

        const { config, verification } = team[0];
        let prefix = stageTitle(state) + ' · 第 ' + state.round + ' 轮 · ';

        if (state.repairRound) {
            prefix = '自动修复 ' + state.repairRound + '/' + state.repairLimit + ' · ' + prefix;
        }
        text = prefix + '正在梳理需求和验收条件 · ' + describeAgent(config, verification);

        if (state.reviews.length) {
            text = prefix + '已收到修改意见，正在修订方案。';
        }

        if (state.stage === 'code') {
            text = prefix + executionProgress(state, team);
        } else if (isReview(state)) {
            const names: string[] = [];
            const pending = pendingMembers(state, team);

            for (const index of pending) {
                const member = team[index];
                names.push(describeAgent(member.config, member.verification));
            }

            const role = pending[0] === 0 ? '单模型自审' : '待复审';
            const total = state.reviews.length + pending.length;
            const progress = '已收到 ' + state.reviews.length + '/' + total + ' 份意见';
            text = prefix + progress + ' · ' + role + ' · ' + names.join('、');
        }
    }

    return text;
}

export function finishExecution(state: Execution): void {

    state.stage = 'done';

    if (state.startedAt !== undefined) {
        const duration = Date.now() - state.startedAt;

        if (duration >= 0) {
            state.durationMs = duration;
        }
    }
}

function acceptCandidate(state: Execution): string {

    delete state.reviewSources;
    let status = 'running';

    if (state.stage === 'plan_review') {
        state.stage = 'code';
        state.round = 1;
        state.reviews = [];
        state.feedback = '';
    } else if (state.changes.length > 0) {
        state.stage = 'apply';
    } else {
        finishExecution(state);
        status = 'completed';
        state.message = '执行完成，成果已保存到会话。';
    }

    return status;
}

function requiresConfirmation(change: ProjectChange): boolean {

    return     change.operation === 'delete'
           ||  change.operation === 'rename';
}

function requestRevision(state: Execution): void {

    delete state.assignments;
    delete state.contributions;
    delete state.reviewSources;
    state.stage = state.stage === 'plan_review' ? 'plan' : 'code';
    state.round++;
}

export function advanceReview(state: Execution, review: Review, teamSize: number, executorCount = 0): string {

    state.reviews.push(review);

    return settleReview(state, teamSize, executorCount);
}

export function settleReview(state: Execution, teamSize: number, executorCount = 0): string {

    let status = 'running';

    if (state.reviews.length === Math.max(1, teamSize - 1 - executorCount)) {
        if (!state.reviews.some(revisionRequested)) {
            if (state.changes.some(requiresConfirmation)) {
                status = 'awaiting_review';
                state.message = '复审已通过。包含删除或重命名，请核对文件后再采纳。';
            } else {
                status = acceptCandidate(state);
            }
        } else {
            const policy = reviewPolicy(state);

            if (!policy.bAvailable) {
                status = 'awaiting_review';
                state.message = '复审设置不完整，已暂停。请核对候选或补充意见。';
            } else if (policy.bAtLimit) {
                status = 'awaiting_review';
                state.message = stageTitle(state) + '达到上限，仍有修改意见。可开启持续模式、补充意见或人工采纳。';
            } else {
                requestRevision(state);
            }
        }
    }

    return status;
}

export function decide(state: Execution, action: unknown, feedback: unknown, messages: ChatMessage[]): string {

    let status = 'running';

    if (action === 'accept') {
        messages.push({ role: 'user', text: '采纳第 ' + state.round + ' 轮' + stageTitle(state) + '的候选版本。' });
        status = acceptCandidate(state);
    } else if (action === 'continue_review') {
        if (!canContinueReview(state)) {
            throw new Problem(409, '仅达到轮数上限且仍有修改意见的复审可以开启持续模式并继续。');
        }

        setTaskReviewMode(state, true, messages);
        requestRevision(state);
    } else if (action === 'revise') {
        if (typeof feedback !== 'string') {
            throw new Problem(400, '请提供修改意见。');
        }

        if (    !feedback.trim()
            ||  feedback.length > 4000) {
            throw new Problem(400, '修改意见需要 1 至 4000 个字符。');
        }

        state.feedback = feedback.trim();
        messages.push({ role: 'user', text: state.feedback });
        requestRevision(state);
    } else {
        throw new Problem(409, '请对当前版本作出决定。');
    }

    return status;
}

export function checkpoint(task: TaskSnapshot): Execution {

    if (!task.execution) {
        throw new Problem(409, '找不到执行进度。');
    }

    return structuredClone(task.execution);
}
