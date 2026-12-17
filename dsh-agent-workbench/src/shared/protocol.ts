import type { LiveOutput } from '@workbench/contracts';

export const ROUTE = '/api/agent-workbench';

export const PACKAGE_NAME = '@local/dsh-agent-workbench';

export const TASK_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export interface Links {
    ids: string[];

    selected: string;
}

export interface Cursor {
    epoch: string;

    revision: number;

    preview: number;
}

export interface Update extends Cursor {
    output?: LiveOutput;
}

export interface Command {
    action: string;

    path?: string;

    method?: string;

    data?: object;

    taskId?: string;

    sessionId?: string;

    cursor?: Cursor;
}

export interface ConversationExcerpt {
    messages: { role: string; text: string }[];

    summary?: string;
}
