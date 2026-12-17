import { isReviewLimit, type Execution, type Review, type ReviewModes, type Settings } from './contracts.js';

export const reviewFields = {
    plan: { limit: 'planReviewLimit', mode: 'bContinuousPlanReview' },
    result: { limit: 'resultReviewLimit', mode: 'bContinuousResultReview' },
    code: { limit: 'codeReviewLimit', mode: 'bContinuousCodeReview' }
} as const;

export enum ReviewKind {
    Plan = 'plan',
    Result = 'result',
    Code = 'code'
}

function deliveryReview(directory: string): ReviewKind {

    return directory ? ReviewKind.Code : ReviewKind.Result;
}

export function taskReviewKinds(directory: string): ReviewKind[] {

    return [ReviewKind.Plan, deliveryReview(directory)];
}

export function taskReviewModes(settings: ReviewModes, directory: string): ReviewModes {

    const modes: ReviewModes = {};

    for (const kind of taskReviewKinds(directory)) {
        const { mode } = reviewFields[kind];
        modes[mode] = settings[mode] === true;
    }

    return modes;
}

export function reviewKind(state: Execution): ReviewKind {

    let kind = ReviewKind.Plan;

    if (    state.stage !== 'plan'
        &&  state.stage !== 'plan_review') {
        kind = deliveryReview(state.directory);
    }

    return kind;
}

export function displayStage(state: Execution): string {

    let stage = state.stage;

    if (stage === 'code_review') {
        stage = reviewKind(state) + '_review';
    }

    return stage;
}

export function reviewLimit(settings: Settings, kind: ReviewKind): number {

    let limit = settings.codeReviewLimit;

    if (kind === ReviewKind.Plan) {
        limit = settings.planReviewLimit;
    } else if (kind === ReviewKind.Result) {
        // 旧任务的成果复审与代码复审共用一个上限。
        limit = settings.resultReviewLimit ?? settings.codeReviewLimit;
    }

    return limit;
}

export function sameReviewSettings(expected: Settings, current: Settings): boolean {

    let bSame = true;

    for (const kind of Object.values(ReviewKind)) {
        const { mode } = reviewFields[kind];

        if (reviewLimit(expected, kind) !== reviewLimit(current, kind)) {
            bSame = false;
            break;
        }

        if ((expected[mode] ?? false) !== (current[mode] ?? false)) {
            bSame = false;
            break;
        }
    }

    return bSame;
}

interface ReviewPolicy {
    bAvailable: boolean;

    bContinuous: boolean;

    bAtLimit: boolean;
}

export function reviewPolicy(state: Execution): ReviewPolicy {

    // 旧版或不完整的进度不能因缺失上限而进入无限循环。
    const policy = { bAvailable: false, bContinuous: false, bAtLimit: true };

    if (state.settings) {
        if (['plan', 'plan_review', 'code', 'code_review'].includes(state.stage)) {
            const kind = reviewKind(state);
            const limit = reviewLimit(state.settings, kind);

            if (isReviewLimit(limit)) {
                policy.bAvailable = true;
                policy.bContinuous = state.settings[reviewFields[kind].mode] === true;
                policy.bAtLimit = policy.bContinuous ? false : state.round >= limit;
            }
        }
    }

    return policy;
}

export function revisionRequested(review: Review): boolean {

    return review.verdict === 'revise';
}

export function canContinueReview(state: Execution): boolean {

    let bEligible = false;

    if (    state.stage === 'plan_review'
        ||  state.stage === 'code_review') {
        const policy = reviewPolicy(state);

        if (policy.bAvailable) {
            if (policy.bAtLimit) {
                bEligible = state.reviews.some(revisionRequested);
            }
        }
    }

    return bEligible;
}
