import type { ServerResponse } from 'node:http';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import type { LiveOutput, OutputEntry, RunTiming } from '../shared/contracts.js';
import type { CliLimits } from '../shared/timeouts.js';
import { describeAgent, type CliBinding } from '../shared/cli.js';
import { codexSessionId } from './cli/codex.js';
import { DshOutputReader } from './cli/decode.js';
import type { RunLimits } from './cli/runner.js';
import { agentKey } from '../shared/agents.js';

const previewSize = 6000;
const scanLimit = 256 * 1024;

// 只读取顶层、明确指定的字符串值。尾部可能正好截断在 JSON 转义或字符中间。
function visibleString(source: string, keys: string[]): string {

    const text = source.trimStart();
    let value = '';
    let depth = 0;
    let bKey = false;
    let bWanted = false;

    if (text.startsWith('{')) {
        for (let index = 0; index < text.length; index++) {
            const ch = text[index];

            if (ch === '"') {
                const start = index;

                while (++index < text.length) {
                    if (text[index] === '\\') {
                        index++;
                    } else if (text[index] === '"') {
                        break;
                    }
                }

                if (depth === 1) {
                    if (bKey) {
                        bWanted = keys.includes(text.slice(start + 1, index));
                        bKey = false;
                    } else if (bWanted) {
                        const raw = text.slice(start, index).replace(/\\(?:u[\da-f]{0,3})?$/i, '');

                        try {
                            value = JSON.parse(raw + '"');
                        } catch {
                            // 下一次数据到达时再解码。
                        }

                        break;
                    }
                }
            } else if (    ch === '{'
                       ||  ch === '[') {
                depth++;
                bKey = depth === 1;
                bWanted = false;
            } else if (    ch === '}'
                       ||  ch === ']') {
                depth--;

                if (depth === 0) {
                    break;
                }
            } else if (ch === ',') {
                bKey = depth === 1;
                bWanted = false;
            }
        }
    }

    return value;
}

function codexMessage(line: string, saveSession?: (id: string) => void): string {

    let text = '';
    let event;

    try {
        event = JSON.parse(line);
    } catch {
        // 预览忽略非 JSON 行，完整回执仍由解码器严格校验。
    }

    if (event) {
        if (event.type === 'thread.started') {
            if (saveSession) {
                if (typeof event.thread_id === 'string') {
                    if (codexSessionId.test(event.thread_id)) {
                        saveSession(event.thread_id);
                    }
                }
            }
        } else if (event.type === 'item.completed') {
            if (event.item) {
                if (event.item.type === 'agent_message') {
                    if (typeof event.item.text === 'string') {
                        text = event.item.text;
                    }
                }
            }
        }
    }

    return text;
}

function cleanLog(text: string): string {

    return stripVTControlCharacters(text)
        .replace(/(token|password|api[_-]?key|secret|bearer|authorization)(["'\s:=]+)[^\r\n]*/ig, '$1$2***')
        .replace(/(?:sk-|ghp_|npm_)[a-z\d_-]{10,}/ig, '***')
        .slice(-previewSize);
}

class ModelPreview {
    private readonly decoder = new StringDecoder('utf8');

    private readonly dsh = new DshOutputReader();

    private dshText = '';

    private bDshFailed = false;

    private input = '';

    private last = 0;

    private bQueued = false;

    public constructor(
        private readonly taskId: string,
        private readonly format: string,
        private readonly timing: RunTiming,
        private readonly emit: (text?: string) => void,
        private readonly saveSession?: (id: string) => void
    ) {

    }

    public collect(chunk: Buffer, bDiagnostic: boolean): void {

        if (!bDiagnostic) {
            const part = this.decoder.write(chunk);

            if (this.format === 'codex') {
                this.readLines(part);
            } else if (this.format === 'dsh') {
                this.readDshLines(part);
            } else if (this.input.length < scanLimit) {
                this.input += part.slice(0, scanLimit - this.input.length);
                const now = Date.now();

                if (!this.bQueued) {
                    if (now - this.last > 60) {
                        this.flush();
                    } else {
                        this.bQueued = true;
                        setTimeout(this.flush.bind(this), 60).unref();
                    }
                }
            }
        }
    }

    public monitoring(): RunLimits {

        const { totalMs, idleMs } = this.timing;

        return {
            totalMs, idleMs, taskId: this.taskId,
            onActivity: this.activity.bind(this), onReminder: this.remind.bind(this)
        };
    }

    private remind(minutes: number): void {

        if (minutes > 0) {
            this.timing.reminderMinutes = minutes;
        } else {
            delete this.timing.reminderMinutes;
        }

        this.emit();
    }

    private activity(): void {

        this.timing.lastActivityAt = Date.now();
        this.emit();
    }

    public [Symbol.dispose](): void {

        if (this.format === 'dsh') {
            this.readDshLines(this.decoder.end() + '\n');
        }

        this.timing.finishedAt = Date.now();
        this.emit();
    }

    private flush(): void {

        this.last = Date.now();
        this.bQueued = false;
        const message = visibleString(this.input, ['result', 'text', 'response']);
        this.publish(message);
    }

    private readLines(part: string): void {

        const lines = (this.input + part).split('\n');
        this.input = (lines.pop() ?? '').slice(0, scanLimit);

        for (const line of lines) {
            this.publish(codexMessage(line, this.saveSession));
        }
    }

    private readDshLines(part: string): void {

        if (!this.bDshFailed) {
            const lines = part.split('\n');

            if (lines.length === 1) {
                this.input += part;
            } else {
                lines[0] = this.input + lines[0];
                this.input = lines.pop() ?? '';

                try {
                    for (const line of lines) {
                        if (line.trim()) {
                            this.previewDshLine(line);
                        }
                    }
                } catch {
                    this.bDshFailed = true;
                    this.input = '';
                }
            }
        }
    }

    private previewDshLine(line: string): void {

        const event = this.dsh.read(line);

        if (event.type === 'session') {
            if (this.saveSession) {
                this.saveSession(event.sessionId);
            }
        } else if (event.type === 'text') {
            this.dshText = cleanLog(this.dshText + event.text);
            this.emit(this.dshText);
        } else if (event.type === 'final') {
            this.dshText = cleanLog(event.text);
            this.emit(this.dshText);
        }
    }

    private publish(message: string): void {

        const body = message.replace(/^\s*\x60{3}(?:json)?\s*/i, '');
        const text = visibleString(body, ['result', 'reason', 'plan']);

        if (text) {
            this.emit(text.slice(-previewSize));
        }
    }
}

export class ScriptLog {
    private readonly stdout = new StringDecoder('utf8');

    private readonly stderr = new StringDecoder('utf8');

    private readonly tails = ['', ''];

    private lines = '';

    public constructor(private readonly emit: (text: string) => void) {

    }

    public collect(chunk: Buffer, bDiagnostic: boolean): void {

        const decoder = bDiagnostic ? this.stderr : this.stdout;
        const channel = bDiagnostic ? 1 : 0;
        const data = this.tails[channel] + decoder.write(chunk);
        const end = data.lastIndexOf('\n') + 1;

        // 密钥和它的标签可能分属两个数据块。未结束的行暂不推送。
        if (end > 0) {
            this.lines = (this.lines + cleanLog(data.slice(0, end))).slice(-previewSize);
            this.emit(this.lines);
        }

        this.tails[channel] = data.slice(end, end + previewSize);
    }

    public get text(): string {

        return (this.lines + cleanLog(this.tails.join('\n'))).slice(-previewSize).trimEnd();
    }
}

export class ExecutionOutput {
    private readonly clients = new Set<ServerResponse>();

    private readonly entries = new Map<string, OutputEntry>();

    private readonly busyAgentIds = new Set<string>();

    private readonly failedAgentIds = new Set<string>();

    private sequence = 0;

    private last = 0;

    private pending?: NodeJS.Timeout;

    public constructor(private readonly taskId = '') {

    }

    public subscribe(response: ServerResponse): void {

        response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store, no-transform'
        });
        this.clients.add(response);
        response.once('close', this.clients.delete.bind(this.clients, response));
        this.send(response);
    }

    public advance(sequence: number, bClear: boolean): void {

        if (this.pending) {
            this.publish();
        }

        this.sequence = sequence;

        if (bClear) {
            this.entries.clear();
            this.busyAgentIds.clear();
            this.failedAgentIds.clear();
        }

        this.publish();
    }

    public verification(limits: CliLimits): ModelPreview {

        const timing = { ...limits, startedAt: Date.now(), lastActivityAt: 0 };
        this.entries.set('verification', { name: '模型验证', text: '', timing });
        this.schedule();

        return new ModelPreview(this.taskId, '', timing, this.schedule.bind(this));
    }

    public model(
        member: number, binding: CliBinding, signal: AbortSignal, limits: CliLimits, saveSession?: (id: string) => void
    ): ModelPreview {

        const { config, verification } = binding;
        const role = member === 0 ? '主办' : '复审';
        const name = role + ' · ' + describeAgent(config, verification);
        const timing = { ...limits, startedAt: Date.now(), lastActivityAt: 0 };
        const entry = { name, text: '', timing };
        const key = agentKey(binding);
        this.entries.set(key, entry);
        this.schedule();

        return new ModelPreview(this.taskId, config.format, timing, this.preview.bind(this, signal, key, entry), saveSession);
    }

    public memberStarted(key: string): void {

        this.busyAgentIds.add(key);
        this.failedAgentIds.delete(key);
        this.schedule();
    }

    public memberFinished(key: string, bFailed: boolean): void {

        if (this.busyAgentIds.delete(key)) {
            if (bFailed) {
                this.failedAgentIds.add(key);
            }

            this.schedule();
        }
    }

    public forget(key: string): void {

        this.entries.delete(key);
        this.busyAgentIds.delete(key);
        this.failedAgentIds.delete(key);
    }

    private preview(signal: AbortSignal, member: string, entry: OutputEntry, text?: string): void {

        if (!signal.aborted) {
            if (this.entries.get(member) === entry) {
                if (text !== undefined) {
                    entry.text = text;
                }

                this.schedule();
            }
        }
    }

    public script(name: string): ScriptLog {

        return new ScriptLog(this.update.bind(this, name, Date.now()));
    }

    private update(name: string, startedAt: number, text: string): void {

        this.entries.set('script', { name, startedAt, text });
        this.schedule();
    }

    private schedule(): void {

        const now = Date.now();

        if (now - this.last >= 60) {
            this.publish();
        } else if (!this.pending) {
            this.pending = setTimeout(this.publish.bind(this), 60);
            this.pending.unref();
        }
    }

    private publish(): void {

        clearTimeout(this.pending);
        this.pending = undefined;
        this.last = Date.now();

        for (const client of this.clients) {
            this.send(client);
        }
    }

    private send(client: ServerResponse): void {

        const data: LiveOutput = {
            sequence: this.sequence, entries: [...this.entries.values()],
            busyAgentIds: [...this.busyAgentIds], failedAgentIds: [...this.failedAgentIds]
        };

        if (!client.write('event: output\ndata: ' + JSON.stringify(data) + '\n\n')) {
            client.destroy();
        }
    }

    public finish(): void {

        this.entries.clear();
        clearTimeout(this.pending);

        for (const client of this.clients) {
            client.end();
        }

        this.clients.clear();
    }
}
