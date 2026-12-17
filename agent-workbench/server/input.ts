import type { IncomingMessage } from 'node:http';
import { isReviewLimit, type DraftInput, type DraftUpdate, type NoteInput, type ReviewModes, type Settings } from '../shared/contracts.js';
import { reviewFields } from '../shared/reviews.js';
import { isCliTimeouts } from '../shared/timeouts.js';
import { Problem } from './problem.js';

type Fields = Record<string, unknown>;

// Even fully escaped UTF-16 code units in a 50,000-character draft fit this budget.
export const maxBytes = 320 * 1024;

export async function readFields(request: IncomingMessage): Promise<Fields> {

    const mediaType = request.headers['content-type'] ?? '';

    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(mediaType)) {
        throw new Problem(415, '请使用 UTF-8 编码的 JSON。');
    }

    if (Number(request.headers['content-length']) > maxBytes) {
        throw new Problem(413, '请求内容过大。');
    }

    const chunks: Buffer[] = [];
    let size = 0;

    for await (const chunk of request.iterator({ destroyOnReturn: false })) {

        size += chunk.length;

        if (size > maxBytes) {
            throw new Problem(413, '请求内容过大。');
        }

        chunks.push(chunk);
    }

    let fields: unknown;

    try {
        const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        fields = JSON.parse(json);
    } catch {
        throw new Problem(400, '无法读取 JSON。');
    }

    return requireObject(fields);
}

export function requireObject(fields: unknown): Fields {

    if (typeof fields !== 'object' || fields === null) {
        throw new Problem(400, '请求内容应为 JSON 对象。');
    }

    if (Array.isArray(fields)) {
        throw new Problem(400, '请求内容应为 JSON 对象。');
    }

    return fields as Fields;
}

function readText(value: unknown, label: string, max: number, bTrim: boolean, bAllowEmpty = false): string {

    if (typeof value !== 'string') {
        throw new Problem(400, label + '必须是文本。');
    }

    const trimmed = value.trim();
    const text = bTrim ? trimmed : value;

    if (!bAllowEmpty) {
        if (trimmed.length === 0) {
            throw new Problem(400, label + '不能为空。');
        }
    }

    if (text.length > max) {
        throw new Problem(400, `${label}最多允许 ${max} 个字符。`);
    }

    if (/[\0\uD800-\uDFFF]/u.test(text)) {
        throw new Problem(400, label + '包含无效字符。');
    }

    return text;
}

export function expectedSequence(value: unknown): number {

    if (typeof value !== 'number') {
        throw new Problem(400, '请提供任务版本号。');
    }

    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Problem(400, '任务版本号应为正整数。');
    }

    return value;
}

function draftSequence(value: unknown): number {

    let sequence = 0;

    if (value !== 0) {
        sequence = expectedSequence(value);
    }

    return sequence;
}

export function autosaveInput(fields: Fields): DraftUpdate {

    return {
        title: readText(fields.title, '标题', 120, false, true),
        content: readText(fields.content, '任务内容', 50000, false, true),
        expectedSequence: draftSequence(fields.expectedSequence)
    };
}

export function submission(fields: Fields): { id: string; input: DraftUpdate } {

    let id = '';
    let sequence = 0;

    if (fields.draftId !== undefined) {
        id = readText(fields.draftId, '草稿编号', 36, false);
        sequence = draftSequence(fields.expectedSequence);
    } else if (fields.expectedSequence !== undefined) {
        throw new Problem(400, '缺少草稿编号。');
    }

    return { id, input: { ...draftInput(fields), expectedSequence: sequence } };
}

export function draftInput(fields: Fields): DraftInput {

    return {
        title: readText(fields.title, '标题', 120, true),
        content: readText(fields.content, '任务内容', 50000, false)
    };
}

export function draftUpdate(fields: Fields): DraftUpdate {

    return { ...draftInput(fields), expectedSequence: expectedSequence(fields.expectedSequence) };
}

export function noteInput(fields: Fields): NoteInput {

    return {
        text: readText(fields.text, '备注', 4000, false),
        expectedSequence: expectedSequence(fields.expectedSequence)
    };
}

function reviewLimit(value: unknown): number {

    if (!isReviewLimit(value)) {
        throw new Problem(400, '审查上限应为 1 到 20 的整数。');
    }

    return value as number;
}

export function readReviewModes(fields: Fields): ReviewModes {

    const options: ReviewModes = {};

    for (const { mode } of Object.values(reviewFields)) {
        if (Object.hasOwn(fields, mode)) {
            const value = fields[mode];

            if (typeof value !== 'boolean') {
                throw new Problem(400, '复审持续模式必须设为开启或关闭。');
            }

            options[mode] = value;
        }
    }

    return options;
}

export function readReviewOptions(fields: Fields): Partial<Settings> {

    const options: Partial<Settings> = readReviewModes(fields);

    if (Object.hasOwn(fields, 'resultReviewLimit')) {
        options.resultReviewLimit = reviewLimit(fields.resultReviewLimit);
    }

    return options;
}

export function settingsInput(value: unknown): Settings {

    const fields = requireObject(value);

    const settings: Settings = {
        planReviewLimit: reviewLimit(fields.planReviewLimit),
        codeReviewLimit: reviewLimit(fields.codeReviewLimit),
        ...readReviewOptions(fields)
    };

    if (Object.hasOwn(fields, 'timeouts')) {
        if (!isCliTimeouts(fields.timeouts)) {
            throw new Problem(400, '请完整填写超时设置。各阶段为 1 到 1440 的整数分钟，空闲超时允许为 0。');
        }

        settings.timeouts = fields.timeouts;
    }

    return settings;
}
