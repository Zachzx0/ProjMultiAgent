export interface CliTimeouts {
    verification: number;

    plan: number;

    plan_review: number;

    code: number;

    code_review: number;

    idle: number;
}

export interface CliLimits {
    totalMs: number;

    idleMs: number;
}

export const defaultTimeouts: CliTimeouts = Object.freeze({
    verification: 3, plan: 30, plan_review: 15, code: 120, code_review: 30, idle: 10
});

const keys = Object.keys(defaultTimeouts) as Array<keyof CliTimeouts>;

function validMinutes(value: unknown, min: number): boolean {

    let bValid = false;

    if (typeof value === 'number') {
        if (Number.isInteger(value)) {
            bValid = value >= min && value <= 1440;
        }
    }

    return bValid;
}

export function isCliTimeouts(value: unknown): value is CliTimeouts {

    let bValid = false;

    if (typeof value === 'object' && value !== null) {
        const fields = value as Record<string, unknown>;
        bValid = Object.keys(fields).length === keys.length;

        for (const key of keys) {
            if (!validMinutes(fields[key], key === 'idle' ? 0 : 1)) {
                bValid = false;
                break;
            }
        }
    }

    return bValid;
}

export function sameTimeouts(left = defaultTimeouts, right = defaultTimeouts): boolean {

    let bSame = true;

    for (const key of keys) {
        if (left[key] !== right[key]) {
            bSame = false;
            break;
        }
    }

    return bSame;
}

export function cliLimits(stage: string, timeouts = defaultTimeouts): CliLimits {

    if (!isCliTimeouts(timeouts)) {
        throw new Error('CLI 超时设置无效');
    }

    if (    !Object.hasOwn(defaultTimeouts, stage)
        ||  stage === 'idle') {
        throw new Error('CLI 调用阶段无效');
    }

    const totalMs = timeouts[stage as keyof CliTimeouts] * 60000;
    const idleMs = timeouts.idle * 60000;

    return { totalMs, idleMs: idleMs < totalMs ? idleMs : 0 };
}
