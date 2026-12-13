import { describeAgent, type CliBinding } from '../shared/cli.js';
import type { ChatMessage, Execution, ProjectChange, Review, Settings, TaskSnapshot } from '../shared/contracts.js';
import { Problem } from './problem.js';
import { checkLabel } from './checks.js';

const stages = new Map([
    ['plan', '制定方案'], ['plan_review', '方案复审'], ['code', '执行方案'],
    ['code_review', '成果复审'], ['apply', '写入项目'], ['done', '完成'],
    ['build', '编译项目'], ['test', '运行测试']
]);

export function stageTitle(state: Execution): string {

    return stages.get(state.stage) ?? '未知步骤';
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

// 旧快照按选择顺序串行复审。新回执携带成员下标，可乱序返回。
export function pendingMembers(state: Execution, teamSize: number): number[] {

    const members: number[] = [];
    const first = teamSize === 1 ? 0 : 1;
    const finished = new Set<number>();

    for (const [index, review] of state.reviews.entries()) {
        finished.add(review.member ?? index + first);
    }

    for (let index = first; index < teamSize; index++) {
        if (!finished.has(index)) {
            members.push(index);
        }
    }

    return members;
}

function reviewLimit(state: Execution): number {

    const bPlan = state.stage === 'plan_review';

    return bPlan ? state.settings.planReviewLimit : state.settings.codeReviewLimit;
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
        text = prefix + '主办 · ' + describeAgent(config, verification);

        if (isReview(state)) {
            const names: string[] = [];

            for (const index of pendingMembers(state, team.length)) {
                const member = team[index];
                names.push(describeAgent(member.config, member.verification));
            }

            const role = team.length === 1 ? '单模型自审' : '待复审';
            text = prefix + role + ' · ' + names.join('、');
        }
    }

    return text;
}

function acceptCandidate(state: Execution): string {

    let status = 'running';

    if (state.stage === 'plan_review') {
        state.stage = 'code';
        state.round = 1;
        state.reviews = [];
        state.feedback = '';
    } else if (state.changes.length > 0) {
        state.stage = 'apply';
    } else {
        state.stage = 'done';
        status = 'completed';
        state.message = '执行完成，成果已保存到会话。';
    }

    return status;
}

function revisionRequested(review: Review): boolean {

    return review.verdict === 'revise';
}

function requiresConfirmation(change: ProjectChange): boolean {

    return     change.operation === 'delete'
           ||  change.operation === 'rename';
}

function requestRevision(state: Execution): void {

    state.stage = state.stage === 'plan_review' ? 'plan' : 'code';
    state.round++;
}

export function advanceReview(state: Execution, review: Review, teamSize: number): string {

    state.reviews.push(review);

    return settleReview(state, teamSize);
}

export function settleReview(state: Execution, teamSize: number): string {

    let status = 'running';

    if (state.reviews.length === Math.max(1, teamSize - 1)) {
        if (!state.reviews.some(revisionRequested)) {
            if (state.changes.some(requiresConfirmation)) {
                status = 'awaiting_review';
                state.message = '复审已通过。包含删除或重命名，请核对文件后再采纳。';
            } else {
                status = acceptCandidate(state);
            }
        } else if (state.round < reviewLimit(state)) {
            requestRevision(state);
        } else {
            status = 'awaiting_review';
            state.message = stageTitle(state) + '达到上限，仍有修改意见。请确认采纳或补充意见。';
        }
    }

    return status;
}

export function decide(state: Execution, action: unknown, feedback: unknown, messages: ChatMessage[]): string {

    let status = 'running';

    if (action === 'accept') {
        messages.push({ role: 'user', text: '采纳第 ' + state.round + ' 轮' + stageTitle(state) + '的候选版本。' });
        status = acceptCandidate(state);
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
