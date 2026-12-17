import { Problem } from '../../../agent-workbench/server/problem';
import type { ConversationExcerpt } from '../shared/protocol';

interface Session {
    seq: number;

    readEvents(begin: number, end: number): Promise<readonly unknown[]>;
}

export type Sessions = Pick<ReadonlyMap<string, Session>, 'get'>;

function record(value: unknown): Record<string, unknown> {

    let result: Record<string, unknown> = {};

    if (typeof value === 'object' && value !== null) {
        result = value as Record<string, unknown>;
    }

    return result;
}

// Explicit allowlist. Never include injected context, tool results, attachments or reasoning blocks.
function visibleText(message: Record<string, unknown>, expected: string): string {

    const parts: string[] = [];
    const source = record(message.source);
    const origin = expected === 'assistant' ? 'model' : 'user';

    if (message.role === expected && source.kind === origin && Array.isArray(message.content)) {
        for (const value of message.content) {
            const block = record(value);

            if (block.type === 'text' && typeof block.text === 'string') {
                parts.push(block.text);
            }
        }
    }

    return parts.join('').trim();
}

// A local extract uses only the visible messages already offered for selection.
function summarize(messages: ConversationExcerpt['messages']): string {

    const parts: string[] = [];

    for (const message of messages.slice(-6)) {
        let text = message.text.replace(/\s+/g, ' ');

        if (text.length > 300) {
            text = text.slice(0, 300) + '…';
        }

        parts.push(message.role + ' · ' + text);
    }

    return parts.join('\n\n');
}

export async function conversation(id: string, sessions?: Sessions): Promise<ConversationExcerpt> {

    const session = sessions && sessions.get(id);

    if (!session) {
        throw new Problem(409, '请先打开对应的原生会话，再选择需要引用的内容。');
    }

    const result: ConversationExcerpt = { messages: [] };
    const end = session.seq;
    const events = await session.readEvents(Math.max(0, end - 600), end);
    let remaining = 128000;

    for (let i = events.length - 1; i >= 0 && remaining > 0 && result.messages.length < 80; i -= 1) {
        const event = record(events[i]);
        const data = record(event.data);
        let role = '';
        let text = '';

        if (event.type === 'user/message') {
            role = 'user';
            text = visibleText(data, role);
        } else if (event.type === 'assistant/message' && !data.interrupted) {
            role = 'assistant';
            text = visibleText(record(data.message), role);
        }

        if (text) {
            const limit = Math.min(remaining, 24000);

            if (text.length > limit) {
                text = text.slice(0, limit) + '…';
            }

            result.messages.push({ role, text });
            remaining -= text.length;
        }
    }

    result.messages.reverse();
    result.summary = summarize(result.messages);

    return result;
}
