import type { CliBinding } from './cli.js';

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

export interface TaskEvent {
    sequence: number;

    kind: string;

    text: string;

    createdAt: string;
}

export interface TaskSummary {
    id: string;

    title: string;

    createdAt: string;

    updatedAt: string;

    sequence: number;
}

export interface TaskSnapshot extends TaskSummary {
    content: string;

    events: TaskEvent[];

    bindings?: CliBinding[];
}

export interface Settings {
    planReviewLimit: number;

    codeReviewLimit: number;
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
