import { createHash } from 'node:crypto';
import { agentKey } from '../shared/agents.js';
import type { CliBinding } from '../shared/cli.js';
import type { DraftInput, Execution } from '../shared/contracts.js';
import { assignmentContext } from './delegation.js';
import { isReview } from './workflow.js';

export interface MaterialSource {
    team?: CliBinding[];

    state: Execution;

    requirement: DraftInput;

    binding: CliBinding;

    member: number;

    cwd: string;

    previous?: AuthorReceipt;
}

export interface AuthorReceipt {
    revision: string;

    instructions: number;

    memberInstructions: number;

    proof: string;
}

export interface Packet {
    body: string;

    bDelta: boolean;
}

function memberOrders(turn: MaterialSource): string[] {

    const orders = turn.state.memberInstructions ?? {};

    return orders[agentKey(turn.binding)] ?? [];
}

// 只对主办已见过的材料签名。候选以工作台校验后的版本为准，意见和本轮分工另发。
function revision(turn: MaterialSource, instructions: number, memberInstructions: number): string {

    const { binding, requirement, state, cwd } = turn;
    const { config, verification, effort, bFast } = binding;
    const { title, content } = requirement;
    const { authorSession, directory, plan, result, changes, repairRound, repairLog, appliedFiles } = state;
    const hash = createHash('sha256');
    hash.update(JSON.stringify([
        authorSession, agentKey(binding), config.id, config.revision, config.executable, config.template,
        config.runArgs, config.resumeArgs, config.format, verification.provider, verification.model,
        verification.actualModel, effort, bFast, cwd, directory, title, content, repairRound, repairLog, appliedFiles,
        (state.instructions ?? []).slice(0, instructions), memberOrders(turn).slice(0, memberInstructions)
    ]));

    for (const value of [plan, result, changes]) {
        hash.update(JSON.stringify(value));
    }

    return hash.digest('hex');
}

export function authorReceipt(turn: MaterialSource, proof: string): AuthorReceipt {

    const instructions = (turn.state.instructions ?? []).length;
    const memberInstructions = memberOrders(turn).length;

    return { revision: revision(turn, instructions, memberInstructions), instructions, memberInstructions, proof };
}

function canReuse(turn: MaterialSource, receipt: AuthorReceipt, session: string): boolean {

    const { state, binding } = turn;
    let bMatch = false;

    if (session && session === state.authorSession) {
        if (turn.member === 0) {
            if (!isReview(state)) {
                if (binding.verification.bSession) {
                    bMatch = receipt.revision === revision(turn, receipt.instructions, receipt.memberInstructions);
                }
            }
        }
    }

    return bMatch;
}

function candidate(state: Execution): object {

    const { stage, plan, result, changes } = state;
    const fields: Record<string, unknown> = {};

    if (stage !== 'plan') {
        fields.plan = plan;
    } else if (plan) {
        fields.plan = plan;
    }

    if (stage === 'code_review') {
        fields.result = result;
        fields.changes = changes;
    } else if (stage === 'code') {
        if (result) {
            fields.result = result;
        }

        if (changes.length) {
            fields.changes = changes;
        }
    }

    if (state.repairRound) {
        if (state.repairLog !== undefined) {
            fields.repairLog = state.repairLog;
        }

        if (state.appliedFiles !== undefined) {
            fields.appliedFiles = state.appliedFiles;
        }
    }

    return fields;
}

export function packet(turn: MaterialSource, action: string, project: string, session: string, proof: string): Packet {

    const { requirement, state, previous } = turn;
    const { stage, round, feedback, repairRound } = state;
    const reviews = isReview(state) ? [] : state.reviews;
    const memberInstructions = memberOrders(turn);
    const instructions = state.instructions ?? [];
    const assignment = assignmentContext(state, turn.team ?? [], turn.member);
    const { title, content } = requirement;
    let task = action;

    if (memberInstructions.length) {
        task += '在本轮职责和权限范围内按顺序执行 memberInstructions 中用户给你的指令。仍须完成当前步骤并严格遵守回执格式。';
    }

    // 分工材料末尾只给出本轮的空模板。上轮候选可能含其他成员的提案，不能作为本轮回执。
    const format: { replyTemplate?: object } = {};

    if (stage === 'code') {
        if (turn.member > 0) {
            format.replyTemplate = project ? { proof, result: '', changes: [] } : { proof, result: '' };
        }
    }

    let body: string;
    let bDelta = false;

    if (process.env.AWB_COMMUNICATION === 'baseline') {
        const { plan, result, changes, repairLog, appliedFiles } = state;
        body = JSON.stringify({
            task, stage, round, memberInstructions, project, title, requirement: content,
            plan, result, changes, reviews, feedback, instructions, repairRound, repairLog, appliedFiles,
            ...assignment, ...format, proof
        });
    } else {
        const materials = { requirement: content, ...candidate(state) };
        const latest = { ...assignment, reviews, feedback, stage, round, repairRound, ...format, proof };
        body = JSON.stringify({ title, ...materials, project, task, instructions, memberInstructions, ...latest });

        if (previous) {
            if (canReuse(turn, previous, session)) {
                const delta = JSON.stringify({
                    title, project,
                    task: task + '沿用原会话中 reuse 所列材料的最新版本。两组指令只列新增项。回执另须以 previousProof 返回上次工作回执的 proof，无法恢复则填空串。',
                    reuse: Object.keys(materials),
                    instructions: instructions.slice(previous.instructions),
                    memberInstructions: memberInstructions.slice(previous.memberInstructions),
                    ...latest
                });

                // 短需求可能还不够抵消续接说明和校验字段的开销。
                if (Buffer.byteLength(delta) + 64 < Buffer.byteLength(body)) {
                    body = delta;
                    bDelta = true;
                }
            }
        }
    }

    return { body, bDelta };
}
