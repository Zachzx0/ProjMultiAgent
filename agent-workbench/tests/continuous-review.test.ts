import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatMessage, Settings } from '../shared/contracts.js';
import { canContinueReview, reviewFields, ReviewKind, reviewLimit, reviewPolicy } from '../shared/reviews.js';
import { advanceReview, decide, initialExecution, setTaskReviewMode, stageTitle } from '../server/workflow.js';

const legacy = { planReviewLimit: 3, codeReviewLimit: 3 };
const revise = { reviewer: 'beta', verdict: 'revise', reason: '补充验证结果', member: 1 };
const approve = { reviewer: 'gamma', verdict: 'accept', reason: '通过', member: 2 };

function repeatReview(kind: ReviewKind): void {

    const { mode } = reviewFields[kind];
    const settings = { ...legacy, [mode]: true };
    const directory = kind === ReviewKind.Result ? '' : 'project';
    const state = initialExecution(directory, settings);
    const bPlan = kind === ReviewKind.Plan;
    const review = bPlan ? 'plan_review' : 'code_review';

    for (let round = 1; round <= 50; round++) {
        state.stage = review;
        state.reviews = [];
        assert.equal(state.round, round);
        assert.equal(reviewPolicy(state).bContinuous, true);
        assert.equal(advanceReview(state, revise, 4, 1), 'running');
        assert.equal(state.stage, review);
        assert.equal(state.round, round);
        assert.equal(advanceReview(state, approve, 4, 1), 'running');
        assert.equal(state.stage, bPlan ? 'plan' : 'code');
        assert.deepEqual(state.reviews, [revise, approve]);
        assert.equal(state.round, round + 1);
    }

    state.stage = review;
    state.reviews = [];
    assert.equal(advanceReview(state, approve, 1), bPlan ? 'running' : 'completed');
    assert.equal(state.stage, bPlan ? 'code' : 'done');
    assert.equal(reviewPolicy(state).bContinuous, false);

    if (bPlan) {
        assert.equal(state.round, 1);
        assert.deepEqual(state.reviews, []);
    }
}

function checkIndependentModes(): void {

    const settings = { ...legacy, codeReviewLimit: 5, resultReviewLimit: 2 };
    assert.equal(reviewLimit({ ...legacy, codeReviewLimit: 7 }, ReviewKind.Result), 7);

    for (const kind of Object.values(ReviewKind)) {
        const { mode } = reviewFields[kind];
        const options: Settings = { ...settings, [mode]: true };

        for (const target of Object.values(ReviewKind)) {
            const state = initialExecution(target === ReviewKind.Result ? '' : 'project', options);
            state.stage = target === ReviewKind.Plan ? 'plan_review' : 'code_review';
            state.round = reviewLimit(options, target);
            assert.equal(advanceReview(state, revise, 1), target === kind ? 'running' : 'awaiting_review');
            assert.equal(canContinueReview(state), target !== kind);
        }
    }
}

function resumeAtLimit(): void {

    const state = initialExecution('project', legacy);
    const messages: ChatMessage[] = [];
    state.stage = 'code_review';
    state.round = 10;
    state.result = '第十轮候选';
    state.feedback = '先前的补充要求';
    assert.equal(advanceReview(state, revise, 3), 'running');
    assert.equal(advanceReview(state, { ...revise, member: 2 }, 3), 'awaiting_review');
    assert.equal(stageTitle(state), '代码复审');
    assert.equal(decide(state, 'continue_review', undefined, messages), 'running');
    assert.equal(state.settings.bContinuousCodeReview, true);
    assert.deepEqual(legacy, { planReviewLimit: 3, codeReviewLimit: 3 });
    assert.equal(state.round, 11);
    assert.equal(state.stage, 'code');
    assert.equal(state.result, '第十轮候选');
    assert.equal(state.feedback, '先前的补充要求');
    assert.equal(state.reviews.length, 2);
    assert.match(messages[0].text, /代码复审.*持续模式/);

    setTaskReviewMode(state, false, messages);
    assert.equal(reviewPolicy(state).bContinuous, false);
    state.reviews = [];
    state.stage = 'code_review';
    assert.equal(advanceReview(state, revise, 1), 'awaiting_review');
    assert.equal(state.round, 11);
}

function rejectDamagedSnapshot(): void {

    const state = initialExecution('project', { ...legacy, codeReviewLimit: 0, bContinuousCodeReview: true });
    state.stage = 'code_review';
    assert.equal(advanceReview(state, revise, 1), 'awaiting_review');
    assert.equal(reviewPolicy(state).bContinuous, false);
    assert.equal(canContinueReview(state), false);
    assert.throws(decide.bind(null, state, 'continue_review', undefined, []), /仍有修改意见/);
}

function protectManualApproval(): void {

    for (const operation of ['delete', 'rename']) {
        const state = initialExecution('project', { ...legacy, bContinuousCodeReview: true });
        state.stage = 'code_review';
        state.round = 35;
        state.changes = [{ operation, path: 'report.md', before: 'old', after: '', digest: 'digest' }];
        assert.equal(advanceReview(state, approve, 1), 'awaiting_review');
        assert.equal(canContinueReview(state), false);
        assert.match(state.message, /删除或重命名/);
        const before = structuredClone(state);
        assert.throws(decide.bind(null, state, 'continue_review', undefined, []), /仍有修改意见/);
        assert.deepEqual(state, before);
        assert.equal(decide(state, 'accept', undefined, []), 'running');
        assert.equal(state.stage, 'apply');
        assert.equal(reviewPolicy(state).bContinuous, false);
        assert.throws(setTaskReviewMode.bind(null, state, true, []), /不能更改复审模式/);
    }
}

test('方案持续复审超过 50 轮仍等齐所有复审意见，通过后重置执行轮数', repeatReview.bind(null, ReviewKind.Plan));
test('成果持续复审超过 50 轮，最终通过自动完成', repeatReview.bind(null, ReviewKind.Result));
test('代码持续复审超过 50 轮，最终通过自动完成', repeatReview.bind(null, ReviewKind.Code));
test('方案、无目录成果和项目代码的开关与上限独立，旧设置沿用代码上限', checkIndependentModes);
test('旧任务第十轮达到上限，可带着原意见直接修订，再恢复原上限', resumeAtLimit);
test('损坏的进度不会因上限丢失而无限复审', rejectDamagedSnapshot);
test('持续复审通过后仍须手动批准删除和重命名，禁止借续跑跳过确认', protectManualApproval);
