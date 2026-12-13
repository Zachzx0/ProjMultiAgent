import type { CliBinding, CliChoice } from './cli.js';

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

export interface Execution {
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

export interface LiveOutput {
    sequence: number;

    entries: OutputEntry[];
}

export interface OutputEntry {
    name: string;

    text: string;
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
