import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { test } from 'node:test';
import { decodeOutput } from '../server/cli/decode.js';
import { ExecutionOutput } from '../server/output.js';
import type { CliBinding } from '../shared/cli.js';
import type { LiveOutput } from '../shared/contracts.js';

const sessionId = 'session-37361766-9512-4ab9-8eda-7a66099f327d';
const session = { type: 'session', sessionId, cwd: 'work', model: 'claimed-model' };
const final = { type: 'final', sessionId, reason: { kind: 'completed' }, text: '最终结果', model: 'claimed-model' };
const diagnosticEvents = [
    { type: 'status', text: 'status-only' },
    { type: 'thinking', text: 'thinking-only' },
    { type: 'tool_call', text: 'tool-input-only' },
    { type: 'tool_result', text: 'tool-result-only' }
];
const binding: CliBinding = {
    config: {
        id: 'fixture', template: 'dsh', revision: 0, name: 'DSH', executable: 'dsh',
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'dsh', models: []
    },
    verification: {
        provider: 'deepseek', model: 'fixture-model', actualModel: '',
        bPassed: true, bSession: true, checkedAt: '', message: ''
    }
};

function jsonLines(...events: object[]): string {

    const lines: string[] = [];

    for (const event of events) {
        lines.push(JSON.stringify(event));
    }

    return lines.join('\r\n');
}

function rejectStream(source: string): void {

    assert.throws(decodeOutput.bind(null, 'dsh', source), /^Error: CLI /);
}

class PreviewClient extends EventEmitter {
    public readonly messages: string[] = [];

    public writeHead(): void {

    }

    public write(data: string): boolean {

        const body = data.slice('event: output\ndata: '.length);
        const output = JSON.parse(body) as LiveOutput;

        for (const entry of output.entries) {
            this.messages.push(entry.text);
        }

        return true;
    }

    public end(): void {

    }
}

test('DSH decoding takes the completed final text and keeps the model empty', function testDshDecode() {

    const source = jsonLines(session, ...diagnosticEvents, { type: 'text', text: '草稿' }, final);
    assert.deepEqual(decodeOutput('dsh', source), { text: final.text, sessionId, actualModel: '' });
});

test('DSH decoding rejects malformed, failed, incomplete and mixed sessions', function testDshInvalidStream() {

    rejectStream(jsonLines(final));
    rejectStream(jsonLines({ ...session, sessionId: '../other' }, final));
    rejectStream(jsonLines(session, session, final));
    rejectStream(jsonLines(session, { type: 'text', sessionId: 'session-other', text: 'wrong' }, final));
    rejectStream(jsonLines(session, { ...final, sessionId: 'session-other' }));
    rejectStream(jsonLines(session, { ...final, sessionId: undefined }));
    rejectStream(jsonLines(session, { ...final, reason: { kind: 'interrupted' } }));
    rejectStream(jsonLines(session, { ...final, text: '  ' }));
    rejectStream(jsonLines(session, { type: 'error', text: 'secret diagnostic' }, final));
    rejectStream(jsonLines(session, ...diagnosticEvents));
    rejectStream(jsonLines(session, final, { type: 'text', text: 'late' }));
    rejectStream(jsonLines(session) + '\n{\n' + jsonLines(final));
});

test('DSH preview captures the opening session and emits only assistant text', function testDshPreview() {

    const output = new ExecutionOutput();
    const client = new PreviewClient();
    const savedSessions: string[] = [];
    output.subscribe(client as unknown as ServerResponse);
    const signal = new AbortController().signal;
    const preview = output.model(0, binding, signal, { totalMs: 1000, idleMs: 0 }, savedSessions.push.bind(savedSessions));

    try {
        preview.collect(Buffer.from(jsonLines(session)), false);
        assert.deepEqual(savedSessions, []);
        preview.collect(Buffer.from('\r\n'), false);
        assert.deepEqual(savedSessions, [sessionId]);

        preview.collect(Buffer.from(jsonLines({ type: 'text', text: 'stderr-only' }) + '\n'), true);
        preview.collect(Buffer.from(jsonLines(...diagnosticEvents) + '\n'), false);
        output.advance(1, false);
        assert.equal(client.messages.at(-1), '');

        const line = Buffer.from(jsonLines({ type: 'text', text: '草稿' }) + '\n');
        const split = line.indexOf(Buffer.from('草')) + 1;
        preview.collect(line.subarray(0, split), false);
        preview.collect(line.subarray(split), false);
        output.advance(2, false);
        assert.equal(client.messages.at(-1), '草稿');

        preview.collect(Buffer.from(jsonLines(final)), false);
        preview[Symbol.dispose]();
        output.advance(3, false);
        assert.equal(client.messages.at(-1), final.text);
        assert.deepEqual(savedSessions, [sessionId]);
    } finally {
        output.finish();
    }
});

test('DSH preview suppresses output after a wrong-session event', function testDshPreviewWrongSession() {

    const output = new ExecutionOutput();
    const client = new PreviewClient();
    const savedSessions: string[] = [];
    output.subscribe(client as unknown as ServerResponse);
    const signal = new AbortController().signal;
    const preview = output.model(0, binding, signal, { totalMs: 1000, idleMs: 0 }, savedSessions.push.bind(savedSessions));

    try {
        const unexpectedFinal = { ...final, sessionId: 'session-wrong', text: 'unexpected final text' };
        preview.collect(Buffer.from(jsonLines(session, unexpectedFinal, final) + '\n'), false);
        preview[Symbol.dispose]();
        output.advance(1, false);

        assert.deepEqual(savedSessions, [sessionId]);
        assert.equal(client.messages.at(-1), '');
    } finally {
        output.finish();
    }
});
