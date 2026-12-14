import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBytes = 16 * 1024 * 1024;
type Step = Record<string, unknown>;

function requireEvidence(bValid: boolean): asserts bValid {

    if (!bValid) {
        throw new Error('Antigravity 会话记录无法核实');
    }
}

async function readTranscript(sessionId: string, start: number, bFull: boolean): Promise<string> {

    requireEvidence(sessionPattern.test(sessionId));
    const home = process.env.USERPROFILE ?? '';
    requireEvidence(isAbsolute(home));
    let directory = resolve(home);

    for (const part of ['', '.gemini', 'antigravity-cli', 'brain', sessionId, '.system_generated', 'logs']) {
        directory = join(directory, part);
        const entry = await lstat(directory);
        requireEvidence(entry.isDirectory());
    }

    const path = join(directory, bFull ? 'transcript_full.jsonl' : 'transcript.jsonl');
    const entry = await lstat(path);
    requireEvidence(entry.isFile());
    requireEvidence(entry.nlink === 1);
    requireEvidence(entry.size <= maxBytes);
    requireEvidence(entry.mtimeMs >= start);

    await using file = await open(path, 'r');
    const opened = await file.stat();
    requireEvidence(opened.dev === entry.dev);
    requireEvidence(opened.ino === entry.ino);
    const bytes = Buffer.alloc(entry.size + 1);
    const { bytesRead } = await file.read(bytes);
    requireEvidence(bytesRead === entry.size);
    requireEvidence((await file.stat()).mtimeMs === entry.mtimeMs);

    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
}

function isContentTruncated(step: Step): boolean {

    const fields = step.truncated_fields;
    let bTruncated = false;

    if (fields !== undefined) {
        requireEvidence(Array.isArray(fields));
        requireEvidence(    fields.length > 0
                        &&  fields.length <= 2);
        requireEvidence(new Set(fields).size === fields.length);

        for (const field of fields) {
            if (field === 'content') {
                bTruncated = true;
            } else {
                // 仅内部字段被省略时，不影响对完整正文和模型的核验。
                requireEvidence(field === 'thinking');
            }
        }
    }

    return bTruncated;
}

function finalResponse(steps: Step[]) {

    const event = steps[steps.length - 1];
    requireEvidence(event.source === 'MODEL');
    requireEvidence(event.type === 'PLANNER_RESPONSE');
    requireEvidence(event.status === 'DONE');
    requireEvidence(event.error === undefined);
    requireEvidence(event.tool_calls === undefined);
    requireEvidence(typeof event.content === 'string');
    requireEvidence(typeof event.model === 'string');
    requireEvidence(/^[a-z0-9_][a-z0-9._:+-]{0,159}$/i.test(event.model));
    checkReads(steps, event.model);

    return { model: event.model, text: event.content, bTruncated: isContentTruncated(event) };
}

function checkResumeNotice(event: Step): void {

    requireEvidence(event.type === 'SYSTEM_MESSAGE');
    requireEvidence(event.status === 'DONE');
    requireEvidence(event.model === undefined);
    requireEvidence(event.error === undefined);
    requireEvidence(event.tool_calls === undefined);
    requireEvidence(event.truncated_fields === undefined);
    requireEvidence(typeof event.content === 'string');
    requireEvidence(event.content.trim().length > 0);
}

async function currentTurn(sessionId: string, start: number, bResumed: boolean, bFull = false): Promise<Step[]> {

    requireEvidence(Number.isSafeInteger(start));
    requireEvidence(start > 0);
    const log = await readTranscript(sessionId, start, bFull);
    requireEvidence(log.endsWith('\n'));
    const lines = log.slice(0, -1).split('\n');
    const finished = Date.now();
    const steps: Step[] = [];
    let previous = 0;

    for (const [index, line] of lines.entries()) {
        const event: Step = JSON.parse(line);
        requireEvidence(event.step_index === index);
        requireEvidence(typeof event.created_at === 'string');
        const time = Date.parse(event.created_at);
        requireEvidence(time >= previous);
        requireEvidence(time <= finished);
        previous = time;

        // agy 的 created_at 只记录到秒，文件修改时间另按毫秒核对。
        if (time < Math.floor(start / 1000) * 1000) {
            continue;
        }

        if (steps.length === 0) {
            requireEvidence(event.source === 'USER_EXPLICIT');
            requireEvidence(event.type === 'USER_INPUT');
            requireEvidence(event.status === 'DONE');
        } else if (event.source === 'SYSTEM') {
            // 指定旧会话续接时，agy 可能紧接本轮输入写入一条系统通知。保留步骤用于两份记录的比对。
            requireEvidence(bResumed);
            requireEvidence(index > 1);
            requireEvidence(steps.length === 1);
            checkResumeNotice(event);
        } else {
            requireEvidence(event.source === 'MODEL');
        }

        steps.push(event);
    }

    requireEvidence(steps.length >= 2);

    return steps;
}

function checkReadResult(step: Step): void {

    requireEvidence(step.type === 'GENERIC');
    requireEvidence(step.tool_calls === undefined);

    if (step.status === 'ERROR') {
        // 新增文件在复审时尚未落盘。仅接受已配对的 read_file 明确报告路径不存在。
        requireEvidence(step.error === 'file does not exist');
        requireEvidence(step.model === undefined);
    } else {
        requireEvidence(step.status === 'DONE');
        requireEvidence(step.error === undefined);
    }
}

// 工具结果不提供模型证据，正文和实际模型必须来自同一轮最后一条完整回复。
function checkReads(steps: Step[], model: string): void {

    let pending = 0;

    const first = steps[1].source === 'SYSTEM' ? 2 : 1;

    for (let index = first; index < steps.length - 1; index++) {
        const step = steps[index];

        if (pending > 0) {
            checkReadResult(step);
            pending -= 1;
        } else {
            requireEvidence(step.status === 'DONE');
            requireEvidence(step.error === undefined);
            requireEvidence(step.type === 'PLANNER_RESPONSE');
            requireEvidence(step.model === model);
            requireEvidence(step.content === undefined);
            requireEvidence(!isContentTruncated(step));
            requireEvidence(Array.isArray(step.tool_calls));
            requireEvidence(step.tool_calls.length > 0);

            for (const call of step.tool_calls) {
                requireEvidence(call.name === 'read_file');
            }

            pending = step.tool_calls.length;
        }
    }

    requireEvidence(pending === 0);
}

function checkSameTurn(summary: Step[], full: Step[]): void {

    requireEvidence(full.length === summary.length);

    for (const [index, step] of summary.entries()) {
        const original = full[index];

        for (const field of ['step_index', 'created_at', 'source', 'type', 'status', 'model']) {
            requireEvidence(original[field] === step[field]);
        }
    }
}

// agy 在简略记录中保留首尾和省略的 UTF-8 字节数。仍须用完整记录逐字核对标准输出。
function checkExcerpt(excerpt: string, text: string): void {

    const marker = /\n<truncated ([1-9]\d*) bytes>\n/.exec(excerpt);
    requireEvidence(marker !== null);
    const prefix = excerpt.slice(0, marker.index);
    const suffix = excerpt.slice(marker.index + marker[0].length);
    requireEvidence(prefix.length > 0);
    requireEvidence(suffix.length > 0);
    requireEvidence(text.startsWith(prefix));
    requireEvidence(text.endsWith(suffix));
    const omitted = Buffer.byteLength(text) - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
    requireEvidence(omitted === Number(marker[1]));
}

export async function antigravityToolFailure(sessionId: string, start: number, bResumed: boolean): Promise<string> {

    let message = '';

    try {
        const steps = await currentTurn(sessionId, start, bResumed);
        const last = steps[steps.length - 1];
        const request = steps[steps.length - 2];
        requireEvidence(request.type === 'PLANNER_RESPONSE');
        requireEvidence(request.status === 'DONE');
        requireEvidence(Array.isArray(request.tool_calls));
        requireEvidence(request.tool_calls.length === 1);
        requireEvidence(last.type === 'GENERIC');
        requireEvidence(last.status === 'ERROR');
        requireEvidence(typeof last.error === 'string');

        if (/permission check failed|user denied permission|permission denied/i.test(last.error)) {
            const bCommand = request.tool_calls[0].name === 'run_command';
            const tool = bCommand ? '终端命令' : '工具调用';
            message = 'CLI Antigravity 拒绝了需要授权的' + tool + '，本轮没有生成最终回复。';
        }
    } catch {
        // 会话缺失或不匹配时保留原诊断，不回显命令、路径或原始日志。
    }

    return message;
}

export async function antigravityModel(sessionId: string, start: number, text: string, bResumed = false): Promise<string> {

    let model = '';

    try {
        const reply = text.trim();
        requireEvidence(reply.length > 0);
        const steps = await currentTurn(sessionId, start, bResumed);
        let response = finalResponse(steps);

        if (response.bTruncated) {
            const full = await currentTurn(sessionId, start, bResumed, true);
            checkSameTurn(steps, full);
            const original = finalResponse(full);
            requireEvidence(!original.bTruncated);
            checkExcerpt(response.text, original.text);
            response = original;
        }

        requireEvidence(response.text.trim() === reply);
        model = response.model;
    } catch {
        // 不把解析错误里的正文带入诊断，也不以请求参数代替实际回复记录。
        model = '';
    }

    return model;
}
