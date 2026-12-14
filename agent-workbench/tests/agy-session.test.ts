import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rename, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { antigravityModel } from '../server/cli/agy-session.js';
import { decodeAntigravityOutput } from '../server/cli/decode.js';

const sessionId = '11111111-2222-4333-8444-555555555555';
const previousHome = process.env.USERPROFILE;
const start = Math.floor(Date.now() / 1000) * 1000 - 2500;
const created = new Date(start - 500).toISOString().replace('.000Z', 'Z');
const input = {
    source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: created,
    model: 'requested', truncated_fields: ['content']
};
const reply = {
    source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: created,
    model: 'reported-model', content: '  result\n'
};
const readCall = { name: 'read_file', args: {} };
const readRequest = {
    source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: created,
    model: reply.model, tool_calls: [readCall]
};
const batchRequest = { ...readRequest, tool_calls: [readCall, readCall] };
const readResult = {
    source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: created,
    content: 'file contents', truncated_fields: ['content']
};
let home: string;
let directory: string;
let file: string;

async function createProfile(): Promise<void> {

    home = await mkdtemp(join(tmpdir(), 'workbench-agy-session-'));
    process.env.USERPROFILE = home;
    directory = join(home, '.gemini', 'antigravity-cli', 'brain', sessionId, '.system_generated', 'logs');
    await mkdir(directory, { recursive: true });
    file = join(directory, 'transcript.jsonl');
}

async function removeProfile(): Promise<void> {

    if (previousHome === undefined) {
        delete process.env.USERPROFILE;
    } else {
        process.env.USERPROFILE = previousHome;
    }

    await rm(home, { recursive: true, force: true });
}

function transcript(...events: object[]): string {

    let log = '';

    for (const [index, event] of events.entries()) {
        log += JSON.stringify({ step_index: index, ...event }) + '\n';
    }

    return log;
}

async function expectMissing(id = sessionId, text = 'result'): Promise<void> {

    assert.equal(await antigravityModel(id, start, text), '');
}

async function readTurn(): Promise<void> {

    await writeFile(file, transcript(input, reply));
    assert.equal(await antigravityModel(sessionId, start, '\nresult '), reply.model);
    await expectMissing(sessionId, 'different');
    await expectMissing(sessionId, ' ');
    await expectMissing('../' + sessionId);

    const old = new Date(start - 5000).toISOString();
    const previous = [{ ...input, created_at: old }, { ...reply, created_at: old, model: 'old' }];
    await writeFile(file, transcript(...previous));
    await expectMissing();
    await writeFile(file, transcript(...previous, input, reply));
    assert.equal(await antigravityModel(sessionId, start, 'result'), reply.model);
}

async function readTurnWithTools(): Promise<void> {

    const logs = [
        transcript(input, readRequest, readResult, reply),
        transcript(input, readRequest, readResult, readRequest, readResult, reply),
        transcript(input, batchRequest, readResult, readResult, reply)
    ];

    for (const log of logs) {
        await writeFile(file, log);
        assert.equal(await antigravityModel(sessionId, start, 'result'), reply.model);
        await expectMissing(sessionId, readResult.content);
    }
}

async function rejectRecords(): Promise<void> {

    const logs = [
        transcript(input),
        transcript(reply),
        transcript(input, input, reply),
        transcript(input, reply, { ...reply, model: 'different' }),
        transcript(input, readRequest, { ...readResult, status: 'FAILED' }, reply),
        transcript(input, { ...readRequest, tool_calls: [{ name: 'run_command' }] }, readResult, reply),
        transcript(input, { ...readRequest, model: 'different' }, readResult, reply),
        transcript(input, readRequest, readResult, reply, reply),
        transcript(input, readRequest, { ...readResult, content: 'result' }),
        transcript(input, readRequest, readResult, { ...reply, truncated_fields: ['content'] }),
        transcript(input, readRequest, readResult, { ...reply, tool_calls: [readCall] }),
        transcript(input, readResult, reply),
        transcript(input, readRequest, reply),
        transcript(input, batchRequest, readResult, reply),
        transcript(input, readRequest, readResult, readResult, reply),
        transcript(input, readRequest, { ...readResult, step_index: 3 }, { ...reply, step_index: 4 }),
        transcript(input, { ...reply, model: undefined }),
        transcript(input, { ...reply, model: 'invalid model' }),
        transcript(input, { ...reply, status: 'RUNNING' }),
        transcript(input, { ...reply, source: 'USER_EXPLICIT' }),
        transcript(input, { ...reply, type: 'TOOL_RESULT' }),
        transcript(input, { ...reply, truncated_fields: ['content'] }),
        transcript(input, { ...reply, created_at: 'invalid' }),
        transcript(input, { ...reply, created_at: new Date(start + 86400000).toISOString() }),
        transcript(input, { ...reply, step_index: 0 }),
        transcript(input, reply).trimEnd(),
        transcript(input, reply) + '{\n'
    ];

    for (const log of logs) {
        await writeFile(file, log);
        await expectMissing();
    }
}

async function reportDeniedCommand(): Promise<void> {

    const request = { ...readRequest, tool_calls: [{ name: 'run_command' }] };
    const failure = { ...readResult, status: 'ERROR', error: 'permission check failed for unsandboxed "private command"' };
    const envelope = { conversation_id: sessionId, status: 'SUCCESS', response: '  ' };
    const empty = JSON.stringify(envelope);
    await writeFile(file, transcript(input, readRequest, readResult, request, failure));

    await assert.rejects(decodeAntigravityOutput(empty, start, ''), {
        message: 'CLI Antigravity 拒绝了需要授权的终端命令，本轮没有生成最终回复。'
    });
    await assert.rejects(decodeAntigravityOutput(empty, start, 'other'), /指定会话/);
    await assert.rejects(decodeAntigravityOutput(empty, Date.now() + 60000, ''), /未返回有效正文/);

    await writeFile(file, transcript(input, readRequest, readResult, reply));
    await assert.rejects(decodeAntigravityOutput(empty, start, ''), /未返回有效正文/);
    const failed = JSON.stringify({ ...envelope, status: 'ERROR', response: 'result' });
    await assert.rejects(decodeAntigravityOutput(failed, start, ''), /未成功完成/);
    const output = '\uFEFF' + JSON.stringify({ ...envelope, response: 'result' });
    assert.equal((await decodeAntigravityOutput(output, start, sessionId)).text, 'result');
}

async function rejectFiles(): Promise<void> {

    await expectMissing();
    await writeFile(file, transcript(input, reply));
    const old = new Date(start - 5000);
    await utimes(file, old, old);
    await expectMissing();
    await truncate(file, (16 * 1024 * 1024) + 1);
    await expectMissing();

    await writeFile(file, transcript(input, reply));
    const alias = join(home, 'alias');
    await link(file, alias);
    await expectMissing();
    await rm(alias);
    const target = join(home, 'target');
    await rename(directory, target);
    await symlink(target, directory, 'junction');
    await expectMissing();
}

beforeEach(createProfile);
afterEach(removeProfile);
test('Antigravity 仅采信本轮已完成且正文一致的模型回复', readTurn);
test('Antigravity 单次、连续或批量读取文件后仅按最终回复核验模型', readTurnWithTools);
test('Antigravity 空正文仅从同一轮记录诊断终端拒绝，不回显命令或用日志补写正文', reportDeniedCommand);
test('Antigravity 缺少模型、回复冲突、截断或格式错误时拒绝核验', rejectRecords);
test('Antigravity 会话记录缺失、过期、超出大小限制或存在链接时拒绝核验', rejectFiles);
