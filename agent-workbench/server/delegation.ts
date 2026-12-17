import { executorMembers } from '../shared/agents.js';
import { describeAgent, type CliBinding, type CliConfig } from '../shared/cli.js';
import type { Assignment, ChatMessage, Execution, ProjectChange, ReviewSource } from '../shared/contracts.js';
import { Problem } from './problem.js';

interface Executor {
    member: number;

    name: string;

    scope: string;
}

function executorScope(config: CliConfig, directory: string): string {

    let scope = '仅根据本轮材料提交提案，不能查看项目目录。';

    if (directory) {
        if (!config.source) {
            if (config.template === 'codebuddy') {
                scope = '只用 Read 读取已知路径的相关普通文件，不能列目录或执行命令。';
            } else if (config.template === 'antigravity') {
                scope = '只用 read_file 读取相关普通文件，不能列目录或执行命令。';
            } else {
                scope = '只读查看本轮材料和项目内相关文件。';
            }
        }
    }

    return scope;
}

export function dutyFor(state: Execution, team: CliBinding[], member: number): string {

    let duty = 'author';

    if (state.stage === 'code') {
        if (member > 0) {
            duty = 'execute';
        } else if (executorMembers(team).length) {
            duty = state.assignments ? 'integrate' : 'delegate';
        }
    } else if (state.stage !== 'plan') {
        duty = 'review';
    }

    return duty;
}

function matchesProposal(candidate: ProjectChange, proposed: ProjectChange): boolean {

    return     candidate.path === proposed.path
           &&  (candidate.operation ?? 'edit') === (proposed.operation ?? 'edit')
           &&  candidate.destination === proposed.destination
           &&  candidate.digest === proposed.digest
           &&  candidate.outputDigest === proposed.outputDigest
           &&  candidate.before === proposed.before
           &&  candidate.after === proposed.after;
}

// 只交接本轮已校验的来源与候选中的匹配位置，不能把未采用的分工正文或文件转发给复审成员。
export function collectReviewSources(state: Execution): ReviewSource[] {

    const sources: ReviewSource[] = [];

    for (const contribution of state.contributions ?? []) {
        const { member, receipt, result, changes } = contribution;

        if (!receipt) {
            continue;
        }

        const { provider, model, transport, toolCalls } = receipt;
        const source: ReviewSource = {
            member, provider, model, transport, bResultQuoted: state.result.includes(result), matchingChanges: []
        };

        if (toolCalls !== undefined) {
            source.toolCalls = toolCalls;
        }

        for (const [index, candidate] of state.changes.entries()) {
            if (!source.bResultQuoted) {
                source.bResultQuoted = candidate.after.includes(result);
            }

            for (const proposed of changes) {
                if (matchesProposal(candidate, proposed)) {
                    source.matchingChanges.push(index);
                    break;
                }
            }
        }

        sources.push(source);
    }

    return sources;
}

export function assignmentContext(state: Execution, team: CliBinding[], member: number): object {

    const duty = dutyFor(state, team, member);
    let details: object = {};

    if (duty === 'delegate') {
        const executors: Executor[] = [];

        for (const index of executorMembers(team)) {
            const { config, verification } = team[index];
            const scope = executorScope(config, state.directory);
            executors.push({ member: index, name: describeAgent(config, verification), scope });
        }

        details = { duty, executors };
    } else if (duty === 'execute') {
        let task = '';

        for (const assignment of state.assignments ?? []) {
            if (assignment.member === member) {
                task = assignment.task;
                break;
            }
        }

        if (!task) {
            throw new Problem(409, '执行成员缺少有效分工，请重新派工。');
        }

        details = { duty, member, assignment: task };
    } else if (duty === 'integrate') {
        details = { duty, assignments: state.assignments, contributions: state.contributions };
    } else if (state.stage === 'code_review') {
        if (state.reviewSources) {
            details = { reviewSources: state.reviewSources };
        }
    }

    return details;
}

function readAssignment(value: unknown, pending: Set<number>): Assignment {

    if (typeof value !== 'object' || value === null) {
        throw new Problem(422, '分工应包含执行成员序号和任务内容。');
    }

    const { member, task } = value as Record<string, unknown>;

    if (typeof member !== 'number') {
        throw new Problem(422, '执行成员序号必须是数字。');
    }

    if (!pending.delete(member)) {
        throw new Problem(422, '主 Agent 指定了非执行成员或重复分配任务。');
    }

    if (typeof task !== 'string') {
        throw new Problem(422, '缺少执行任务的内容。');
    }

    if (!task.trim() || task.length > 6000) {
        throw new Problem(422, '每项分工需要 1 至 6,000 个字符。');
    }

    return { member, task: task.trim() };
}

export function saveAssignments(
    state: Execution, team: CliBinding[], input: unknown, message: ChatMessage
): void {

    const pending = new Set(executorMembers(team));

    if (!Array.isArray(input)) {
        throw new Problem(422, '主 Agent 未返回有效的 assignments 分工列表。');
    }

    if (input.length !== pending.size) {
        throw new Problem(422, '分工必须覆盖本轮全部执行成员，每人一项。');
    }

    const assignments: Assignment[] = [];
    const summary = ['我已按方案分好任务。各成员完成后，我会整合结果并交给独立会话复审。'];

    for (const item of input) {
        const assignment = readAssignment(item, pending);
        const { member, task } = assignment;
        const { verification } = team[member];
        assignments.push(assignment);
        summary.push('执行' + member + ' · ' + verification.model + '　' + task);
    }

    state.assignments = assignments;
    state.contributions = [];
    message.stage = '主 Agent 分派任务';
    message.text = summary.join('\n');
}
