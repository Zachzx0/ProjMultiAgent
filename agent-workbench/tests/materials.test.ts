import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { beginRepair } from '../server/checks.js';
import { collectReviewSources } from '../server/delegation.js';
import { authorReceipt, packet, type MaterialSource } from '../server/materials.js';
import { advanceReview, initialExecution } from '../server/workflow.js';

const originalMode = process.env.AWB_COMMUNICATION;
const action = '按当前步骤完成任务，返回本轮校验码和对应成果。';
const proof = '00000000-0000-4000-8000-000000000001';
const review = { member: 0, reviewer: '复审', verdict: 'revise', reason: '补充空值处理' };
const changes = [
    { path: 'input.txt', before: '旧值', after: '新值', digest: 'a'.repeat(64) },
    { path: 'output.txt', before: '', after: '结果', digest: '' }
];

function useDefault(): void {

    delete process.env.AWB_COMMUNICATION;
}

function restoreMode(): void {

    if (originalMode === undefined) {
        useDefault();
    } else {
        process.env.AWB_COMMUNICATION = originalMode;
    }
}

before(useDefault);
after(restoreMode);

function sample(): MaterialSource {

    const model = { provider: 'local', model: 'mock' };
    const cwd = '/project';

    return {
        cwd, member: 0, state: initialExecution(cwd, { planReviewLimit: 3, codeReviewLimit: 3 }),
        requirement: { title: '整理输入', content: '按原顺序处理所有输入并保留重复项。'.repeat(500) },
        binding: {
            agentId: 'lead',
            config: {
                id: 'local', revision: 1, name: '本地', template: 'custom', executable: 'mock',
                versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: ['{session}'], format: 'json', models: [model]
            },
            verification: { ...model, bPassed: true, bSession: true, actualModel: 'mock', checkedAt: '', message: '' }
        }
    };
}

function read(turn: MaterialSource, bExpectedDelta = false, session = turn.state.authorSession): Record<string, unknown> {

    const { body, bDelta } = packet(turn, action, turn.state.directory, session, proof);
    const data: Record<string, unknown> = JSON.parse(body);
    assert.equal(bDelta, bExpectedDelta);
    assert.equal(data.proof, proof);
    assert.equal(Object.keys(data).at(-1), 'proof');

    if (!bDelta) {
        assert.equal(data.requirement, turn.requirement.content);
        assert.equal(data.reuse, undefined);
    }

    return data;
}

function selectMaterials(): void {

    const turn = sample();
    const { state } = turn;
    const first = read(turn);
    assert.equal(first.plan, undefined);
    assert.equal(first.result, undefined);
    assert.equal(first.changes, undefined);
    assert.deepEqual(Object.keys(first).slice(0, 2), ['title', 'requirement']);

    state.plan = '已通过方案';
    state.result = '待核对成果';
    state.changes = changes;
    state.reviews = [{ ...review, member: 1 }];
    state.authorSession = 'lead-session';
    turn.previous = authorReceipt(turn, 'old');

    // 主办独立自审也不得复用主办会话或看到同轮其他意见。
    state.stage = 'plan_review';
    const plan = read(turn);
    assert.equal(plan.plan, state.plan);
    assert.equal(plan.result, undefined);
    assert.equal(plan.changes, undefined);
    assert.deepEqual(plan.reviews, []);

    state.stage = 'code_review';
    const code = read(turn);
    assert.equal(code.plan, state.plan);
    assert.equal(code.result, state.result);
    assert.deepEqual(code.changes, changes);
    assert.deepEqual(code.reviews, []);
}

function reuseInstructions(): void {

    const turn = sample();
    const { state } = turn;
    state.authorSession = 'session';
    state.plan = '方案';
    state.instructions = ['旧要求'];
    state.memberInstructions = { lead: ['旧指令'], other: ['其他成员指令'] };
    turn.previous = authorReceipt(turn, 'secret-previous-proof');

    state.round = 2;
    state.feedback = '只处理空值';
    state.reviews = [review];
    state.instructions.push('新要求');
    state.memberInstructions.lead.push('新指令');
    const delta = read(turn, true);
    assert.deepEqual(delta.reuse, ['requirement', 'plan']);
    assert.equal(delta.requirement, undefined);
    assert.equal(delta.plan, undefined);
    assert.deepEqual(delta.instructions, ['新要求']);
    assert.deepEqual(delta.memberInstructions, ['新指令']);
    assert.deepEqual(delta.reviews, [review]);
    assert.equal(delta.feedback, state.feedback);
    assert.match(String(delta.task), /previousProof/);
    assert.doesNotMatch(JSON.stringify(delta), /secret-previous-proof|其他成员指令/);

    state.instructions[0] = '改过的要求';
    assert.deepEqual(read(turn).instructions, state.instructions);
    state.instructions[0] = '旧要求';
    state.memberInstructions.lead[0] = '改过的指令';
    assert.deepEqual(read(turn).memberInstructions, state.memberInstructions.lead);
}

function requireMatchingVersion(): void {

    const turn = sample();
    const { state, binding } = turn;
    state.authorSession = 'session';
    state.stage = 'code';
    state.plan = '原方案';
    state.result = '原成果';
    state.changes = changes;
    read(turn);
    turn.previous = authorReceipt(turn, 'old');
    assert.deepEqual(read(turn, true).reuse, ['requirement', 'plan', 'result', 'changes']);
    read(turn, false, '');
    read(turn, false, 'other');

    const { verification, config } = binding;
    const changed = [{ ...changes[0], after: '替换值' }, changes[1]];

    for (const variant of [
        { binding: { ...binding, agentId: 'replacement' } },
        { binding: { ...binding, verification: { ...verification, actualModel: 'new' } } },
        { binding: { ...binding, verification: { ...verification, bSession: false } } },
        { binding: { ...binding, config: { ...config, revision: 2 } } },
        { requirement: { ...turn.requirement, content: '新需求' } },
        { state: { ...state, authorSession: 'new-session' } },
        { state: { ...state, plan: '新方案' } },
        { state: { ...state, result: '新成果' } },
        { state: { ...state, changes: changed } }
    ]) {
        const updated = { ...turn, ...variant };
        const data = read(updated);
        assert.equal(data.plan, updated.state.plan);
        assert.equal(data.result, updated.state.result);
        assert.deepEqual(data.changes, updated.state.changes);
    }

    state.appliedFiles = [{ path: 'input.txt', original: '旧值', current: '新值' }];
    beginRepair(state, '检查失败');
    const repair = read(turn);
    assert.equal(repair.repairLog, '检查失败');
    assert.equal(repair.repairRound, 1);
    assert.deepEqual(repair.appliedFiles, state.appliedFiles);
    assert.equal(repair.result, undefined);
    assert.equal(repair.changes, undefined);

    turn.previous = authorReceipt(turn, 'repair');
    state.repairLog = '第二条诊断';
    assert.equal(read(turn).repairLog, state.repairLog);
}

function isolateAssignments(): void {

    const turn = sample();
    const { state, binding } = turn;
    const executor = { ...binding, agentId: 'executor', bExecutor: true };
    turn.team = [binding, executor, { ...executor, agentId: 'other' }];
    state.stage = 'code';
    state.plan = '已通过的方案';
    state.authorSession = 'session';
    const lead = read(turn);
    assert.equal(lead.duty, 'delegate');
    assert.equal(lead.plan, state.plan);
    assert.equal(lead.replyTemplate, undefined);
    assert.equal(lead.result, undefined);
    assert.equal(lead.changes, undefined);

    state.assignments = [{ member: 1, task: '读取' }, { member: 2, task: '写入' }];
    turn.previous = authorReceipt(turn, 'old');
    state.contributions = [{ member: 2, result: '完成写入', changes }];
    const work = read({ ...turn, binding: executor, member: 1 });
    assert.equal(work.duty, 'execute');
    assert.equal(work.assignment, '读取');
    assert.deepEqual(work.replyTemplate, { proof, result: '', changes: [] });
    assert.equal(work.assignments, undefined);
    assert.equal(work.contributions, undefined);
    assert.equal(work.plan, state.plan);

    state.contributions.push({ member: 1, result: '完成读取', changes: [] });
    const integration = read(turn, true);
    assert.equal(integration.duty, 'integrate');
    assert.equal(integration.replyTemplate, undefined);
    assert.deepEqual(integration.assignments, state.assignments);
    assert.deepEqual(integration.contributions, state.contributions);
}

function delegateWithinScope(): void {

    const turn = sample();
    const { binding, state } = turn;
    const worker = { ...binding, bExecutor: true };
    const codebuddy = { ...worker, config: { ...binding.config, template: 'codebuddy' } };
    const antigravity = { ...worker, config: { ...binding.config, template: 'antigravity' } };
    turn.team = [binding, codebuddy, antigravity, worker];
    state.stage = 'code';
    const delegation = read(turn);
    assert.ok(Array.isArray(delegation.executors));
    const [first, second, third] = delegation.executors;
    assert.match(first.scope, /只用 Read/);
    assert.match(first.scope, /不能列目录/);
    assert.match(second.scope, /只用 read_file/);
    assert.match(second.scope, /不能列目录/);
    assert.match(third.scope, /只读/);

    state.directory = '';
    const textOnly = read(turn);
    assert.ok(Array.isArray(textOnly.executors));

    for (const executor of textOnly.executors) {
        assert.match(executor.scope, /仅根据本轮材料/);
    }
}

test('主办在派工前知道各执行成员可用的读取方式，无项目时不要求查看磁盘', delegateWithinScope);

function isolateCallReceipts(): void {

    const turn = sample();
    const { binding, state } = turn;
    const executor = { ...binding, agentId: 'executor', bExecutor: true };
    turn.team = [binding, executor, { ...binding, agentId: 'reviewer' }];
    state.stage = 'code';
    state.plan = '已通过的方案';
    state.authorSession = 'session';
    state.assignments = [{ member: 1, task: '检查' }];
    const receipt = { provider: 'local', model: 'verified-model', transport: 'acp', toolCalls: 2 };
    const contribution = { member: 1, result: '完成检查', changes: [], receipt };
    state.contributions = [contribution];
    assert.deepEqual(read(turn).contributions, [contribution]);
    turn.previous = authorReceipt(turn, 'old');
    assert.deepEqual(read(turn, true).contributions, [contribution]);
    const worker = read({ ...turn, binding: executor, member: 1 });
    assert.doesNotMatch(JSON.stringify(worker), /verified-model/);
    state.stage = 'code_review';
    const independent = read({ ...turn, member: 2 });
    assert.doesNotMatch(JSON.stringify(independent), /verified-model/);
}

test('原始分工回执只供主办整合，独立复审与其他执行请求不直接携带贡献', isolateCallReceipts);

function verifyReviewSources(): void {

    const turn = sample();
    const { state } = turn;
    const receipt = { provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 0 };
    const extra = { ...receipt, private: '不可转交的工具参数' };
    const original = { ...changes[1], outputDigest: 'x' };
    const other = { ...changes[1], path: '未采用的文件' };
    state.stage = 'code_review';
    state.result = '整合摘要';
    state.changes = [changes[0], original];
    state.contributions = [
        { member: 3, receipt: extra, result: '未采用的清单', changes: [original, other] },
        { member: 4, result: '旧版无回执的提案', changes },
        { member: 5, receipt, result: '摘要', changes: [] }
    ];
    state.reviews = [{ ...review, reason: '另一位复审人的意见' }];
    state.reviewSources = collectReviewSources(state);
    const expected = [
        { ...receipt, member: 3, bResultQuoted: false, matchingChanges: [1] },
        { ...receipt, member: 5, bResultQuoted: true, matchingChanges: [] }
    ];
    assert.deepEqual(state.reviewSources, expected);
    delete state.contributions;

    try {
        for (const mode of ['compact', 'baseline']) {
            process.env.AWB_COMMUNICATION = mode;
            const otherReviewer = read({ ...turn, member: 2 });
            assert.deepEqual(otherReviewer.reviewSources, expected);
            assert.deepEqual(otherReviewer.reviews, []);
            assert.doesNotMatch(JSON.stringify(otherReviewer), /不可转交|未采用|旧版无回执|另一位复审人/);

            for (const stage of ['plan', 'plan_review', 'code']) {
                const otherStage = read({ ...turn, state: { ...state, stage } });
                assert.equal(otherStage.reviewSources, undefined);
            }
        }
    } finally {
        useDefault();
    }

    const accepted = structuredClone(state);
    accepted.reviews = [];
    advanceReview(accepted, { ...review, verdict: 'accept' }, 1);
    assert.equal(accepted.stage, 'apply');
    assert.equal(accepted.reviewSources, undefined);
    advanceReview(state, review, 3);
    assert.equal(state.stage, 'code');
    assert.equal(state.reviewSources, undefined);
}

function compareProposals(): void {

    const { state } = sample();
    const receipt = { provider: 'local', model: 'mock', transport: 'cli' };
    const original = { ...changes[0], outputDigest: 'new-file-hash' };
    state.contributions = [{ member: 1, result: '执行原文', receipt, changes: [original] }];
    state.changes = [
        { ...original, path: 'other.txt' },
        { ...original, operation: 'delete' },
        { ...original, before: '新原文' },
        { ...original, after: '主办改写的执行原文' },
        { ...original, digest: 'changed' },
        { ...original, outputDigest: 'other' },
        { ...original, operation: 'edit' }
    ];
    const sources = collectReviewSources(state);
    assert.deepEqual(sources, [{ ...receipt, member: 1, bResultQuoted: true, matchingChanges: [6] }]);
}

test('同轮复审只获得工作台核对的来源，重做或采纳后清除，未采用的正文和文件不转发', verifyReviewSources);
test('来源核对包括文件版本、操作和完整改动，未统计的调用次数仍为未知', compareProposals);

function textOnlyAssignment(): void {

    const turn = sample();
    turn.state.directory = '';
    turn.state.stage = 'code';
    turn.member = 1;
    turn.state.assignments = [{ member: 1, task: '提交分析全文' }];
    const expected = { proof, result: '' };
    assert.deepEqual(read(turn).replyTemplate, expected);
    process.env.AWB_COMMUNICATION = 'baseline';

    try {
        assert.deepEqual(read(turn).replyTemplate, expected);
    } finally {
        useDefault();
    }
}

function keepShortText(): void {

    const turn = sample();
    turn.requirement.content = '排序';
    turn.state.authorSession = 'session';
    turn.previous = authorReceipt(turn, 'old');
    read(turn);
}

function measure(turn: MaterialSource, index: number): number {

    const session = turn.state.stage.endsWith('_review') ? '' : turn.state.authorSession;
    const currentProof = proof.slice(0, -1) + index;
    const { body } = packet(turn, action, turn.state.directory, session, currentProof);

    return Buffer.byteLength(body);
}

function sixTurns(): number[] {

    const turn = sample();
    const { state } = turn;
    const bytes = [measure(turn, 1)];
    state.authorSession = 'session';
    state.plan = '逐条读取输入并保留原始顺序。'.repeat(800);
    state.stage = 'plan_review';
    turn.previous = authorReceipt(turn, proof);
    bytes.push(measure(turn, 2));
    advanceReview(state, review, 1);
    assert.equal(state.stage, 'plan');
    assert.equal(state.round, 2);
    bytes.push(measure(turn, 3));

    state.plan += '空值保持原样。';
    state.reviews = [];
    state.stage = 'plan_review';
    turn.previous = authorReceipt(turn, proof.slice(0, -1) + '3');
    bytes.push(measure(turn, 4));
    advanceReview(state, { ...review, verdict: 'accept', reason: '已补充空值处理' }, 1);
    assert.equal(state.stage, 'code');
    bytes.push(measure(turn, 5));

    state.stage = 'code_review';
    state.result = '已给出两项改动，尚未执行。';
    state.changes = changes;
    bytes.push(measure(turn, 6));

    return bytes;
}

function sum(total: number, value: number): number {

    return total + value;
}

function compareBytes(): void {

    let baseline: number[];
    process.env.AWB_COMMUNICATION = 'baseline';

    try {
        baseline = sixTurns();
    } finally {
        useDefault();
    }

    const compact = sixTurns();
    const originalBytes = baseline.reduce(sum, 0);
    const compactBytes = compact.reduce(sum, 0);
    assert.ok(compact[2] < baseline[2]);
    assert.ok(compact[4] < baseline[4]);
    assert.ok(compactBytes < originalBytes);
    console.log('六轮出站 JSON 材料字节数', JSON.stringify({ baseline, compact, originalBytes, compactBytes }));
}

test('按阶段选择材料，独立复审保留全部候选并隔离其他意见', selectMaterials);
test('主办续接只收新增指令，历史指令有变化则完整发送', reuseInstructions);
test('会话、成员、模型、候选或修复诊断不匹配时恢复完整材料', requireMatchingVersion);
test('执行成员只收本人分工，主办整合收齐全部分工和成果', isolateAssignments);
test('无项目分工只要求校验码与成果正文，两种材料格式保持一致', textOnlyAssignment);
test('短文保留完整材料', keepShortText);
test('固定长文在一次退回、改稿和通过后比较六轮字节数', compareBytes);
