import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TaskAcp } from '../server/cli/acp.js';
import { hasActivity } from '../server/cli/process.js';
import { codeBuddyTemplate } from '../server/cli/templates.js';
import { initialExecution } from '../server/workflow.js';

const fixture = String.raw`
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const root = join(import.meta.dirname, '..');
const scenario = readFileSync(join(root, 'scenario'), 'utf8');
const args = process.argv.slice(2);
const expectedModel = scenario.startsWith('read-') ? 'hy4flash-free' : 'hy4std';

function record(method) {

    appendFileSync(join(root, 'calls'), method + '\n');
}

function sorting(input, sessionId) {

    const file = join(root, 'session-' + sessionId);
    const history = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const { proof, stage, reviews } = input;
    const reply = { proof, previousProof: history.proof };
    const requirement = input.requirement ?? history.requirement;
    const plan = input.plan ?? history.plan;
    assert.match(requirement, /保留重复值/);

    if (stage === 'plan') {
        reply.plan = '按数值升序输出。'.repeat(1200);

        if (reviews.length) {
            assert.equal(reviews[0].reason, '遗漏保留重复值');
            reply.plan = plan + '保留重复值。';
        }
    } else if (stage === 'code') {
        assert.match(plan, /保留重复值/);
        reply.result = '1 2 2';
    } else {
        assert.deepEqual(history, {});
        assert.deepEqual(reviews, []);
        const bComplete = plan.includes('保留重复值');
        reply.verdict = bComplete ? 'accept' : 'revise';
        reply.reason = bComplete ? '满足要求' : '遗漏保留重复值';

        if (stage === 'code_review') {
            assert.equal(input.result, '1 2 2');
        }
    }

    writeFileSync(file, JSON.stringify({ proof, requirement, plan: reply.plan ?? plan }));

    return reply;
}

function answer(text, sessionId) {

    const input = JSON.parse(text.trim().split('\n').at(-1));
    const { proof } = input;
    let reply = {
        proof: scenario === 'proof' ? 'wrong' : proof,
        plan: '方案', result: '成果', verdict: 'revise', reason: '补充示例'
    };

    if (scenario === 'sorting') {
        reply = sorting(input, sessionId);
    } else if (scenario === 'sources') {
        if (input.stage === 'code_review') {
            assert.match(input.task, /reviewSources/);
            assert.deepEqual(input.reviews, []);
            assert.equal(input.contributions, undefined);
            assert.equal(input.assignments, undefined);
            assert.doesNotMatch(text, /未引用的内部清单|spoofed/);
            assert.deepEqual(input.reviewSources, [{
                member: 1, provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp',
                toolCalls: 0, bResultQuoted: false, matchingChanges: []
            }]);
        } else {
            assert.equal(input.duty, 'integrate');
            assert.equal(input.reviewSources, undefined);
            assert.match(input.task, /复审成员看不到内部/);
            reply.reviewSources = [{ member: 1, provider: 'spoofed' }];
        }
    } else if (scenario.startsWith('read-')) {
        reply.changes = [];

        if (scenario === 'read-proposal') {
            assert.equal(input.round, 2);
            assert.equal(input.duty, 'execute');
            assert.equal(input.reviews.length, 1);
            const header = text.split('\n')[0];
            assert.match(header, /只读计划模式/);
            assert.match(header, /禁止调用 Bash、PowerShell/);
            assert.match(header, /在 result 里列明缺口并标为未验证/);
            assert.match(input.task, /只读提案/);
            assert.match(input.task, /changes 只描述候选改动/);
            assert.match(input.task, /无需改动文件时返回空数组/);
            assert.doesNotMatch(input.task, /必须返回 changes 数组（1 至/);
            assert.deepEqual(input.replyTemplate, { proof, result: '', changes: [] });
            const receipt = { transport: 'forged', model: 'spoofed', toolCalls: 99, private: 'secret' };
            reply = { ...input.replyTemplate, result: '完整材料与核对结论', receipt };
        } else if (scenario === 'read-draft') {
            assert.equal(input.round, 5);
            assert.match(input.task, /候选新文件尚未写入/);
            assert.match(input.task, /before 仍留空，after 提交修改后的全文/);
            assert.equal(input.changes[0].path, '草案.md');
            assert.equal(input.changes[0].digest, '');

            if (input.duty === 'execute') {
                assert.equal(input.member, 3);
                assert.match(text.split('\n')[0], /项目目录为空/);
            } else if (input.duty === 'integrate') {
                assert.equal(input.contributions[0].changes[1].before, '');
                assert.equal(input.contributions[0].changes[1].after, '标题，修订，结尾');
            }

            reply.changes = [
                { path: '材料.txt', before: '', after: '材料' },
                { path: '草案.md', before: '原文', after: '修订' }
            ];
        } else if (scenario.startsWith('read-preface-')) {
            reply.changes = [{ path: '报告.md', before: '', after: '示例 {"值":[1,2]}\n保留引号和右括号 }' }];

            if (scenario === 'read-preface-previous') {
                reply.proof = 'previous';
            } else if (scenario === 'read-preface-missing') {
                delete reply.changes;
            }
        } else if (scenario === 'read-wrong-proof') {
            reply.proof = 'previous';
        } else if (scenario === 'read-missing-changes') {
            delete reply.changes;
        } else if (scenario === 'read-patch') {
            reply.changes = [{ path: 'demo.txt', before: 'old', after: 'new' }];
        }
    }

    return JSON.stringify(reply);
}

function update(sessionId, data) {

    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: data } }));
}

function readEvents(sessionId, meta, toolCallId = 'read-1') {

    const toolMeta = { ...meta, 'codebuddy.ai/toolName': 'Read' };
    const pending = {
        sessionUpdate: 'tool_call', toolCallId, title: 'Read', kind: 'other', status: 'in_progress',
        input: {}, rawInput: {}, _meta: toolMeta
    };

    if (scenario === 'read-late-name') {
        pending.title = '';
        pending._meta = meta;
    } else if (scenario === 'read-no-meta') {
        pending._meta = meta;
    } else if (scenario === 'read-empty-name') {
        pending.title = '';
        pending._meta = { ...meta, 'codebuddy.ai/toolName': '' };
    } else if (scenario === 'read-untrusted') {
        pending._meta = { ...meta, 'codebuddy.ai/toolName': 'Write' };
    }

    update(sessionId, pending);
    const argument = { sessionUpdate: 'tool_call_update', toolCallId, rawInput: { file_path: 'test.txt' } };
    const confirmed = { ...toolMeta, 'codebuddy.ai/toolArgumentsComplete': true };
    update(sessionId, { ...argument, _meta: confirmed });

    if (scenario === 'read-update-only') {
        update(sessionId, { ...argument, _meta: confirmed, kind: 'read' });
    } else if (scenario !== 'read-unresolved') {
        const kind = scenario === 'read-edit' ? 'edit' : 'read';
        const id = scenario === 'read-different' ? 'read-2' : toolCallId;
        update(sessionId, {
            sessionUpdate: 'tool_call', toolCallId: id, kind, status: 'in_progress', _meta: confirmed
        });
    }

    if (scenario === 'read-rename') {
        update(sessionId, { ...argument, _meta: { ...meta, 'codebuddy.ai/toolName': 'Bash' } });
    }

    if (scenario !== 'read-update-only') {
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', _meta: toolMeta });
    }
}

function sendText(sessionId, meta, text) {

    const content = { type: 'text', text };
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content, _meta: meta });
}

function blockedTool(sessionId, meta) {

    const toolCallId = 'tool-1';
    const pending = {
        sessionUpdate: 'tool_call', toolCallId, kind: 'other', title: 'Bash', status: 'in_progress',
        input: {}, rawInput: {}, _meta: { ...meta, 'codebuddy.ai/toolName': 'Bash' }
    };

    if (scenario === 'read-blocked-powershell') {
        pending.kind = 'execute';
        pending.title = 'private-command';
        pending._meta['codebuddy.ai/toolName'] = 'PowerShell';
        pending.rawInput = { command: 'private-command' };
    } else if (scenario === 'read-blocked-unknown') {
        pending.title = 'private-title';
        pending._meta['codebuddy.ai/toolName'] = 'private-name';
    } else if (scenario === 'read-blocked-subagent') {
        pending.title = 'Read';
        pending._meta = { ...meta, 'codebuddy.ai/toolName': 'Read', 'codebuddy.ai/isSubagent': true };
    }

    update(sessionId, pending);
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', _meta: meta });
}

function prefacedReply(sessionId, meta, text) {

    sendText(sessionId, meta, '先核对材料。');
    readEvents(sessionId, meta);
    readEvents(sessionId, meta, 'read-2');
    sendText(sessionId, meta, 'The file is unavailable. I will provide the \x60report\x60 as a proposal.\n\n');

    const fence = '\x60\x60\x60';
    const variants = new Map([
        ['read-preface-fenced', '补充说明。\r\n' + fence + 'json\r\n' + text + '\r\n' + fence],
        ['read-preface-multiple', text + '\n' + text],
        ['read-preface-truncated', text.slice(0, -1)],
        ['read-preface-fragment', '{"previous":\n' + text],
        ['read-preface-array', '[]\n' + text],
        ['read-preface-null', 'null\n' + text],
        ['read-preface-open', fence + 'json\n' + text],
        ['read-preface-close', text + '\n' + fence],
        ['read-preface-tail', text + '\n附加内容'],
        ['read-preface-inline', 'Here is the object: ' + text],
        ['read-preface-long', '说明'.repeat(3000) + '\n' + text]
    ]);
    const body = variants.get(scenario) ?? text;
    sendText(sessionId, meta, body.slice(0, 13));
    sendText(sessionId, meta, body.slice(13));
}

function readReply(sessionId, meta, text) {

    if (scenario.startsWith('read-blocked-')) {
        blockedTool(sessionId, meta);
        sendText(sessionId, meta, text);
    } else if (scenario.startsWith('read-preface-')) {
        prefacedReply(sessionId, meta, text);
    } else if (scenario === 'read-progress') {
        sendText(sessionId, meta, '我先读取项目文件。');
        readEvents(sessionId, meta);
        readEvents(sessionId, meta, 'read-2');
        readEvents(sessionId, meta, 'read-3');
        sendText(sessionId, meta, text.slice(0, 12));
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'read-1', status: 'completed', _meta: meta });
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'read-3', kind: 'read', _meta: meta });
        sendText(sessionId, meta, text.slice(12));
    } else if (    scenario === 'read-plain'
               ||  scenario === 'read-proposal') {
        sendText(sessionId, meta, '先核对材料。');
        readEvents(sessionId, meta);
        readEvents(sessionId, meta, 'read-2');

        if (scenario === 'read-plain') {
            sendText(sessionId, meta, '当前是计划模式，只提供说明。内部样本不要写入报错。');
        } else {
            sendText(sessionId, meta, text);
        }
    } else if (scenario === 'read-other-tool-request') {
        sendText(sessionId, meta, '准备读取');
        readEvents(sessionId, { 'codebuddy.ai/requestId': randomUUID() });
        sendText(sessionId, meta, text);
    } else if (scenario === 'read-no-request') {
        sendText(sessionId, meta, '准备读取');
        readEvents(sessionId, {});
        sendText(sessionId, meta, text);
    } else if (scenario === 'read-no-final') {
        sendText(sessionId, meta, text);
        readEvents(sessionId, meta);
        sendText(sessionId, meta, '  ');
    } else if (scenario === 'read-invalid-final') {
        sendText(sessionId, meta, text);
        readEvents(sessionId, meta);
        sendText(sessionId, meta, '未能完成');
    } else if (scenario === 'read-other-request') {
        sendText(sessionId, { 'codebuddy.ai/requestId': randomUUID() }, '准备读取');
        readEvents(sessionId, meta);
        sendText(sessionId, meta, text);
    } else {
        readEvents(sessionId, meta);
        sendText(sessionId, meta, text);

        if (scenario === 'read-multiple') {
            sendText(sessionId, meta, text);
        }
    }
}

function respond(params) {

    const sessionId = scenario === 'session' ? randomUUID() : params.sessionId;
    const meta = { 'codebuddy.ai/requestId': randomUUID() };
    const prompt = params.prompt[0].text;
    const header = prompt.split('\n')[0];
    assert.match(header, /唯一可用的工具是 Read/);
    assert.doesNotMatch(header, /只允许列目录/);
    const text = answer(prompt, sessionId);

    if (scenario === 'read-empty-project') {
        assert.match(header, /项目目录为空/);
        assert.match(header, /候选改动尚未写入/);
        assert.match(header, /不要调用任何工具/);
        sendText(sessionId, meta, text);
    } else if (scenario === 'read-draft') {
        sendText(sessionId, meta, text);
    } else if (scenario.startsWith('read-')) {
        if (scenario === 'read-patch') {
            assert.doesNotMatch(header, /项目目录为空/);
        }

        readReply(sessionId, meta, text);
    } else {
        sendText(sessionId, meta, text);
    }

    if (scenario === 'write') {
        update(sessionId, { sessionUpdate: 'tool_call', kind: 'edit' });
    } else if (scenario === 'mode-change') {
        update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: 'default' });
    }

    if (scenario !== 'missing') {
        let model = scenario === 'wrong' ? 'hy4flash-free' : 'hy4std';

        if (scenario.startsWith('read-')) {
            model = 'hy4-flash-free';
        } else if (scenario === 'wrong-provider') {
            model = 'Other/hy4std';
        }

        const usage = { model_calls: [{ result: 'success', model }] };
        const evidence = scenario === 'stale' ? { 'codebuddy.ai/requestId': randomUUID() } : meta;
        update(sessionId, { sessionUpdate: 'usage_update', _meta: { ...evidence, usage } });
    }

    return { stopReason: 'end_turn', _meta: meta };
}

if (args.includes('--acp')) {
    assert.deepEqual(args, [
        '--acp', '--acp-transport', 'stdio', '--permission-mode', 'plan',
        '--tools', 'Read', '--allowedTools', 'Read',
        '--disallowedTools', 'Bash', 'PowerShell', '--model', expectedModel
    ]);
    const sessions = new Set();

    for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        record(method);
        let result;

        if (method === 'initialize') {
            assert.equal(params.protocolVersion, 1);
            assert.equal(params.clientCapabilities._meta['codebuddy.ai'].modelCallMetrics, true);
            assert.equal(params.clientCapabilities.fs, undefined);
            assert.equal(params.clientCapabilities.terminal, undefined);
            result = { protocolVersion: 1, agentCapabilities: { loadSession: scenario !== 'no-load' } };
        } else if (    method === 'session/new'
                   ||  method === 'session/load') {
            assert.deepEqual(params.mcpServers, []);
            let sessionId = params.sessionId;

            if (method === 'session/load') {
                assert.equal(sessionId, 'existing');
                update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '旧回复' } });
            } else {
                sessionId = randomUUID();
            }

            sessions.add(sessionId);
            result = { sessionId, configOptions: [
                { id: 'mode', currentValue: scenario === 'mode' ? 'default' : 'plan' },
                { id: 'model', currentValue: scenario === 'model' ? 'hy4flash-free' : expectedModel }
            ] };
        } else {
            assert.equal(method, 'session/prompt');
            assert.ok(sessions.has(params.sessionId));
            result = respond(params);
        }

        console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    }
} else {
    const resume = args.indexOf('--resume');
    const sessionId = resume < 0 ? randomUUID() : args[resume + 1];
    record(resume < 0 ? 'cli' : 'resume ' + sessionId);
    const result = answer(readFileSync(0, 'utf8'), sessionId);
    console.log(JSON.stringify({ result, model: 'hy4std', session_id: sessionId }));
}
`;

export function prepare(root: string, acp: TaskAcp, scenario: string) {

    const template = codeBuddyTemplate();
    const executable = join(root, 'codebuddy.cmd');
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'scenario'), scenario);
    writeFileSync(join(root, 'node_modules', 'buddy.mjs'), fixture);
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\buddy.mjs" %*');

    const config = { ...template.config, executable };
    const verification = {
        provider: 'Hunyuan', model: 'hy4std', actualModel: 'hy4std', bPassed: true, bSession: true, checkedAt: '', message: ''
    };

    if (scenario.startsWith('read-')) {
        verification.model = 'hy4flash-free';
        verification.actualModel = 'hy4-flash-free';
    }

    return {
        acp, state: initialExecution('', { planReviewLimit: 3, codeReviewLimit: 3 }),
        binding: { config, verification }, member: 0, requirement: { title: '排序', content: '保留重复值' },
        cwd: root, savedRoot: join(root, 'Saved'), limits: { totalMs: 10000, idleMs: 0 }, onOutput: hasActivity
    };
}

export function calls(root: string): string[] {

    return readFileSync(join(root, 'calls'), 'utf8').trim().split('\n');
}
