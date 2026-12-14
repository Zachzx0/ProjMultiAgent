import type { CliBinding, CliChoice } from './cli.js';
import type { CliTimeouts } from './timeouts.js';
import type { ProjectProfile } from './project.js';

export interface DraftInput {
    title: string;

    content: string;
}

export interface DraftUpdate extends DraftInput {
    expectedSequence: number;
}

export interface NoteInput {
    text: string;

    expectedSequence: number;
}

export interface ChatMessage {
    createdAt?: string;

    bCancelled?: boolean;

    agentId?: string;

    requestId?: string;

    role: string;

    text: string;

    name?: string;

    model?: string;

    sessionId?: string;

    stage?: string;

    round?: number;

    changes?: ProjectChange[];
}

export interface TaskEvent {
    sequence: number;

    kind: string;

    text: string;

    createdAt: string;

    messages?: ChatMessage[];
}

export interface TaskSummary {
    id: string;

    title: string;

    createdAt: string;

    updatedAt: string;

    sequence: number;

    status?: string;

    preview?: string;
}

export interface Preparation {
    completed: number;

    total: number;

    message: string;
}

export interface TaskSnapshot extends TaskSummary {
    chattingAgentIds?: string[];

    content: string;

    events: TaskEvent[];

    bindings?: CliBinding[];

    choices?: CliChoice[];

    preparation?: Preparation;

    execution?: Execution;
}

export interface Settings {
    planReviewLimit: number;

    codeReviewLimit: number;

    timeouts?: CliTimeouts;
}

export interface ProjectChange {
    operation?: string;

    destination?: string;

    path: string;

    before: string;

    after: string;

    digest: string;

    outputDigest?: string;
}

export interface Review {
    member?: number;

    reviewer: string;

    verdict: string;

    reason: string;
}

export interface AppliedFile {
    path: string;

    original: string;

    current: string;
}

export interface Execution {
    failedAgentIds?: string[];

    profile?: ProjectProfile;

    profileHash?: string;

    repairLimit?: number;

    repairRound?: number;

    repairLog?: string;

    appliedFiles?: AppliedFile[];

    pendingHash?: string;

    memberInstructions?: Record<string, string[]>;

    bBuild?: boolean;

    bTest?: boolean;

    gitBase?: string;

    commitId?: string;

    revertId?: string;

    instructions?: string[];

    stage: string;

    round: number;

    message: string;

    directory: string;

    settings: Settings;

    plan: string;

    result: string;

    changes: ProjectChange[];

    reviews: Review[];

    feedback: string;

    authorSession: string;
}

export interface AgentUpdate {
    status: string;

    execution: Execution;

    bindings: CliBinding[];
}

export interface LiveOutput {
    sequence: number;

    entries: OutputEntry[];

    busyAgentIds?: string[];

    failedAgentIds?: string[];
}

export interface OutputEntry {
    startedAt?: number;

    name: string;

    text: string;

    timing?: RunTiming;
}

export const idleReminderMinutes = [10, 30, 60, 120] as const;

export function reminderDuration(minutes: number): string {

    return minutes % 60 === 0 ? minutes / 60 + ' 小时' : minutes + ' 分钟';
}

export interface ModelReminder {
    taskId: string;

    name: string;

    minutes: number;
}

export interface RunTiming {
    startedAt: number;

    lastActivityAt: number;

    totalMs: number;

    idleMs: number;

    reminderMinutes?: number;

    finishedAt?: number;
}

export function canRetryFresh(task: TaskSnapshot): boolean {

    const { execution, bindings = [] } = task;
    let bEligible = false;

    if (execution) {
        if (['plan', 'code'].includes(execution.stage)) {
            if (execution.directory) {
                if (execution.authorSession) {
                    if (bindings.length > 0) {
                        bEligible = bindings[0].config.resumeArgs.includes('{session}');
                    }
                }
            }
        }
    }

    return bEligible;
}

export function isReviewLimit(value: unknown): boolean {

    let bValid = false;

    if (typeof value === 'number') {

        if (Number.isInteger(value)) {
            bValid = value >= 1 && value <= 20;
        }
    }

    return bValid;
}
