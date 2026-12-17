import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { TaskAcp } from '../server/cli/acp.js';
import { prepareChanges } from '../server/project.js';
import { performTurn } from '../server/turn.js';
import { advanceReview } from '../server/workflow.js';
import { calls, prepare } from './acp-fixture.js';

const previous = process.env;
const prefix = join(tmpdir(), 'acp-turn-');

beforeEach(function enableAcp() {

    process.env = { ...previous, AWB_COMMUNICATION: 'codebuddy-acp' };
});

afterEach(function restoreEnvironment() {

    process.env = previous;
});

async function reuseAuthorSession(reviewer: number): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = prepare(root.path, acp, 'normal');
    const signal = AbortSignal.timeout(15000);
    const reviews = new Set<string>();
    let author = '';

    for (const bReused of [false, true]) {
        const { message } = await performTurn(turn, signal);
        assert.ok(message.calls);
        assert.equal(message.calls[0].transport, 'acp');
        assert.equal(message.calls[0].bReused, bReused);
        assert.ok(message.sessionId);

        if (bReused) {
            assert.equal(message.sessionId, author);
        }

        author = message.sessionId;
        const response = await performTurn({ ...turn, member: reviewer }, signal);
        assert.ok(response.review);
        assert.equal(response.review.member, reviewer);
        assert.ok(response.message.calls);
        assert.equal(response.message.calls[0].bReused, bReused);
        assert.ok(response.message.sessionId);
        assert.notEqual(response.message.sessionId, author);
        reviews.add(response.message.sessionId);
        advanceReview(turn.state, response.review, reviewer + 1);
    }

    assert.equal(reviews.size, 2);
    assert.deepEqual(calls(root.path), [
        'initialize', 'session/new', 'session/prompt',
        'initialize', 'session/new', 'session/prompt',
        'session/prompt', 'session/new', 'session/prompt'
    ]);
}

test('ACP 主办复用原进程和会话，每轮自审另开会话', reuseAuthorSession.bind(null, 0));
test('ACP 同一复审员每轮另开会话，保留主办会话', reuseAuthorSession.bind(null, 1));

test('ACP 恢复已有主办会话时不把历史消息计入本轮', async function loadAuthorSession() {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = prepare(root.path, acp, 'load');
    turn.state.authorSession = 'existing';
    const { message } = await performTurn(turn, AbortSignal.timeout(10000));
    assert.deepEqual(calls(root.path), ['initialize', 'session/load', 'session/prompt']);
    assert.equal(message.sessionId, 'existing');
    assert.equal(message.text, '方案');
    assert.ok(message.calls);
    assert.equal(message.calls[0].transport, 'acp');
    assert.equal(message.calls[0].bReused, false);
});

test('ACP 发送材料后，证据不匹配或权限越界均中止且不重跑', async function rejectInvalidReply() {

    for (const scenario of ['wrong', 'wrong-provider', 'missing', 'stale', 'session', 'proof', 'write', 'mode-change']) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = prepare(root.path, acp, scenario);
        await assert.rejects(performTurn(turn, AbortSignal.timeout(10000)), /CLI ACP|回执与当前步骤不匹配/, scenario);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt'], scenario);
        assert.equal(turn.state.stage, 'plan');
        assert.equal(turn.state.authorSession, '');
    }
});

test('未开启试验时 CodeBuddy 仍直接使用命令行', async function defaultCli() {

    delete process.env.AWB_COMMUNICATION;
    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = prepare(root.path, acp, 'normal');
    const { message } = await performTurn(turn, AbortSignal.timeout(10000));
    assert.deepEqual(calls(root.path), ['cli']);
    assert.ok(message.calls);
    assert.equal(message.calls[0].transport, 'cli');
});

test('开启常驻试验也保留用户自定义的参数和推理强度', async function preserveCustomSettings() {

    for (const setting of ['runArgs', 'resumeArgs', 'effort']) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn: Parameters<typeof performTurn>[0] = prepare(root.path, acp, 'normal');
        const { binding } = turn;

        if (setting === 'effort') {
            binding.effort = 'high';
        } else if (setting === 'runArgs') {
            binding.config.runArgs.push('--verbose');
        } else {
            binding.config.resumeArgs.push('--verbose');
        }

        const { message } = await performTurn(turn, AbortSignal.timeout(10000));
        assert.deepEqual(calls(root.path), ['cli']);
        assert.ok(message.calls);
        assert.equal(message.calls[0].transport, 'cli');
    }
});

test('ACP 握手不符或无法恢复时，发送材料前回落原有命令行调用', async function fallbackBeforePrompt() {

    for (const scenario of ['mode', 'model', 'no-load']) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = prepare(root.path, acp, scenario);
        let expected = ['initialize', 'session/new', 'cli'];

        if (scenario === 'no-load') {
            turn.state.authorSession = 'existing';
            expected = ['initialize', 'resume existing'];
        }

        const { message } = await performTurn(turn, AbortSignal.timeout(10000));
        assert.deepEqual(calls(root.path), expected);
        assert.ok(message.calls);
        assert.equal(message.calls[0].transport, 'cli');
        assert.equal(message.text, '方案');
    }
});

function projectTurn(root: string, acp: TaskAcp, scenario: string) {

    const turn = prepare(root, acp, scenario);
    const project = join(root, 'project');
    mkdirSync(project);
    turn.cwd = project;
    turn.state.directory = project;
    turn.state.stage = 'code';
    turn.state.plan = '检查项目';
    turn.state.assignments = [{ member: 3, task: '读取文件' }];
    turn.member = 3;

    return turn;
}

async function secondRoundProposal(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = projectTurn(root.path, acp, 'read-proposal');
    writeFileSync(join(turn.cwd, 'test.txt'), '核对材料');
    turn.state.round = 2;
    turn.state.reviews = [{ member: 1, reviewer: '复审', verdict: 'revise', reason: '请补充证据' }];
    turn.state.assignments = [{ member: 3, task: '提交报告全文和核对结论' }];
    const { message, contribution } = await performTurn(turn, AbortSignal.timeout(10000));
    const receipt = { provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 2 };
    assert.deepEqual(contribution, { member: 3, result: '完整材料与核对结论', changes: [], receipt });
    assert.ok(message.calls);
    assert.equal(message.calls[0].toolCalls, 2);
    assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt']);
}

async function proposeInEmptyProject(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = projectTurn(root.path, acp, 'read-empty-project');
    turn.state.round = 2;
    turn.state.assignments = [{ member: 3, task: '只允许列目录或读取指定项目内的材料。' }];
    const { message, contribution } = await performTurn(turn, AbortSignal.timeout(10000));
    const receipt = { provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 0 };
    assert.deepEqual(contribution, { member: 3, result: '成果', changes: [], receipt });
    assert.ok(message.calls);
    assert.equal(message.calls[0].transport, 'acp');
    assert.equal(message.calls[0].toolCalls, 0);
    assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt']);
}

test('CodeBuddy 在空项目中直接交付二轮提案，无需列目录或读取候选文件', proposeInEmptyProject);

async function reviseDraftInTeam(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = projectTurn(root.path, acp, 'read-draft');
    const { binding, state, savedRoot } = turn;
    const executor = { ...binding, agentId: 'executor', bExecutor: true };
    const team = [binding, { ...binding, agentId: 'reviewer' }, { ...binding, agentId: 'other' }, executor];
    const path = '草案.md';
    const initial = { path, before: '', after: '标题，原文，结尾' };
    state.round = 5;
    state.result = '上轮成果';
    state.changes = prepareChanges(turn.cwd, [initial], savedRoot);
    const snapshot = structuredClone(state);
    const signal = AbortSignal.timeout(20000);
    const { message, contribution } = await performTurn({ ...turn, team, binding: executor }, signal);
    const expected = prepareChanges(turn.cwd, [
        { path: '材料.txt', before: '', after: '材料' },
        { ...initial, after: '标题，修订，结尾' }
    ], savedRoot);

    assert.ok(contribution);
    assert.deepEqual(message.changes, expected);
    assert.deepEqual(contribution.changes, expected);
    assert.deepEqual(state, snapshot);
    state.contributions = [contribution];

    const integrated = await performTurn({ ...turn, member: 0, team }, signal);
    assert.equal(state.stage, 'code_review');
    assert.deepEqual(state.changes, expected);
    assert.deepEqual(integrated.message.changes, expected);
    assert.ok(state.reviewSources);
    assert.deepEqual(state.reviewSources[0].matchingChanges, [0, 1]);
    assert.deepEqual(readdirSync(turn.cwd), []);
}

async function preserveDraftOnConflict(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = projectTurn(root.path, acp, 'read-draft');
    const { state } = turn;
    const draft = { path: '草案.md', before: '', after: '原文重复，原文重复' };
    state.round = 5;
    state.result = '上轮成果';
    state.changes = prepareChanges(turn.cwd, [draft], turn.savedRoot);
    delete state.assignments;
    const snapshot = structuredClone(state);

    await assert.rejects(performTurn({ ...turn, member: 0 }, AbortSignal.timeout(10000)), /上轮候选“草案.md”/);
    assert.deepEqual(state, snapshot);
    assert.deepEqual(readdirSync(turn.cwd), []);
}

test('执行成员和主办能根据未写入的候选提交局部修改，复审来源核对完整新文件', reviseDraftInTeam);
test('主办提交的候选片段有歧义时保留上轮成果与文件', preserveDraftOnConflict);

async function reviewIntegratedSource(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = prepare(root.path, acp, 'sources');
    const { state, binding } = turn;
    const executor = { ...binding, agentId: 'executor', bExecutor: true };
    const reviewer = { ...binding, agentId: 'reviewer' };
    const team = [binding, executor, reviewer];
    const receipt = { provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 0 };
    state.stage = 'code';
    state.assignments = [{ member: 1, task: '提交测试清单' }];
    state.contributions = [{ member: 1, result: '未引用的内部清单', changes: [], receipt }];
    const signal = AbortSignal.timeout(15000);
    const { message } = await performTurn({ ...turn, team }, signal);
    assert.equal(state.stage, 'code_review');
    assert.deepEqual(message.reviewSources, state.reviewSources);
    assert.equal(state.contributions, undefined);
    assert.deepEqual(state.reviewSources, [{ member: 1, ...receipt, bResultQuoted: false, matchingChanges: [] }]);

    // 模拟保存后恢复，由独立复审会话核对来源，不带入主办伪造的记录。
    const restored = JSON.parse(JSON.stringify(state));
    const checked = await performTurn({ ...turn, team, state: restored, member: 2, binding: reviewer }, signal);
    assert.ok(checked.review);
    assert.equal(checked.review.verdict, 'revise');
}

test('整合后重启仍可核对本轮分工凭据，主办不能替换复审来源', reviewIntegratedSource);

async function acceptPrefacedProposal(): Promise<void> {

    for (const scenario of ['read-preface-plain', 'read-preface-fenced']) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = projectTurn(root.path, acp, scenario);
        turn.state.round = 19;
        const snapshot = structuredClone(turn.state);
        const { message, contribution } = await performTurn(turn, AbortSignal.timeout(10000));
        assert.ok(contribution);
        assert.equal(contribution.result, '成果');
        assert.equal(message.text, contribution.result);
        assert.equal(contribution.changes.length, 1);
        assert.equal(contribution.changes[0].after, '示例 {"值":[1,2]}\n保留引号和右括号 }');
        assert.deepEqual(contribution.receipt, {
            provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 2
        });
        assert.deepEqual(turn.state, snapshot);
        assert.deepEqual(readdirSync(turn.cwd), []);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt']);
    }
}

async function rejectPrefacedProposal(): Promise<void> {

    const invalid = /CLI 未返回有效的 JSON 结果/;
    const cases = new Map([
        ['multiple', invalid], ['truncated', invalid], ['fragment', invalid], ['array', invalid],
        ['null', invalid], ['open', invalid], ['close', invalid], ['tail', invalid],
        ['inline', invalid], ['long', invalid], ['review', invalid],
        ['previous', /回执与当前步骤不匹配/], ['missing', /没有返回 changes 数组/]
    ]);

    for (const [name, expected] of cases) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = projectTurn(root.path, acp, 'read-preface-' + name);

        if (name === 'review') {
            turn.state.stage = 'code_review';
        }

        const snapshot = structuredClone(turn.state);
        await assert.rejects(performTurn(turn, AbortSignal.timeout(10000)), expected, name);
        assert.deepEqual(turn.state, snapshot);
        assert.deepEqual(readdirSync(turn.cwd), []);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt'], name);
    }
}

test('执行成员读取后先作简短说明再分段交付，完整提案只收一次并保留原文', acceptPrefacedProposal);
test('执行说明不能掩盖歧义、残缺、过期回执或缺少字段，复审仍严格解析', rejectPrefacedProposal);

async function rejectIncompleteProposal(): Promise<void> {

    const plainError = /^Problem: CodeBuddy 未返回 JSON 对象，无法核对本轮校验码。未采纳该回复。点击「继续执行」重试未完成的分工。$/;
    const cases = new Map([
        ['read-plain', plainError],
        ['read-wrong-proof', /回执与当前步骤不匹配/],
        ['read-missing-changes', /没有返回 changes 数组/],
        ['read-multiple', /CLI 未返回有效的 JSON 结果/]
    ]);

    for (const [scenario, expected] of cases) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = projectTurn(root.path, acp, scenario);
        turn.state.round = 2;
        const snapshot = structuredClone(turn.state);
        await assert.rejects(performTurn(turn, AbortSignal.timeout(10000)), expected, scenario);
        assert.deepEqual(turn.state, snapshot);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt'], scenario);
    }
}

async function proposeFileChange(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    await using acp = new TaskAcp();
    const turn = projectTurn(root.path, acp, 'read-patch');
    const file = join(turn.cwd, 'demo.txt');
    writeFileSync(file, 'old');
    const { contribution } = await performTurn(turn, AbortSignal.timeout(10000));
    assert.ok(contribution);
    assert.equal(contribution.changes.length, 1);
    assert.equal(contribution.changes[0].after, 'new');
    assert.equal(readFileSync(file, 'utf8'), 'old');
}

async function executeWithRead(): Promise<void> {

    const cases = ['read-stream', 'read-late-name', 'read-no-meta', 'read-empty-name', 'read-progress', 'read-no-request'];

    for (const scenario of cases) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = projectTurn(root.path, acp, scenario);

        const { message, contribution } = await performTurn(turn, AbortSignal.timeout(10000));
        const toolCalls = scenario === 'read-progress' ? 3 : 1;
        const receipt = { provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls };
        assert.deepEqual(contribution, { member: 3, result: '成果', changes: [], receipt });
        assert.ok(message.calls);
        assert.equal(message.calls[0].duty, 'execute');
        assert.equal(message.calls[0].transport, 'acp');
        assert.equal(message.calls[0].toolCalls, toolCalls);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt']);
    }
}

async function rejectBlockedTools(): Promise<void> {

    const cases = new Map([
        ['read-blocked-bash', /^Error: CLI ACP 请求调用 Bash，当前只允许 Read 读取文件。已暂停，未重发。$/],
        ['read-blocked-powershell', /^Error: CLI ACP 请求调用 PowerShell，当前只允许 Read 读取文件。已暂停，未重发。$/],
        ['read-blocked-unknown', /^Error: CLI ACP 收到了非读取工具调用$/],
        ['read-blocked-subagent', /^Error: CLI ACP 不允许子代理调用工具$/]
    ]);

    for (const [scenario, expected] of cases) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = projectTurn(root.path, acp, scenario);
        turn.state.round = 2;
        const snapshot = structuredClone(turn.state);
        await assert.rejects(performTurn(turn, AbortSignal.timeout(10000)), expected, scenario);
        assert.deepEqual(turn.state, snapshot);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt'], scenario);
    }
}

async function rejectInvalidReadReply(): Promise<void> {

    const cases = new Map([
        ['read-no-final', /CLI ACP 未返回本轮最终正文/],
        ['read-invalid-final', /CLI 未返回有效的 JSON 结果/],
        ['read-multiple', /CLI 未返回有效的 JSON 结果/],
        ['read-other-tool-request', /CLI ACP 本轮请求编号不一致/],
        ['read-other-request', /CLI ACP 本轮请求编号不一致/],
        ['read-unresolved', /CLI ACP 未确认只读工具类型/],
        ['read-update-only', /CLI ACP 未确认只读工具类型/],
        ['read-different', /CLI ACP 未确认只读工具类型/],
        ['read-edit', /CLI ACP 收到了非读取工具调用/],
        ['read-untrusted', /CLI ACP 收到了非读取工具调用/],
        ['read-rename', /CLI ACP 请求调用 Bash/],
        ['mode-change', /CLI ACP 权限发生变化/],
        ['session', /CLI ACP 收到了其他会话的消息/],
        ['wrong', /CLI ACP 返回的模型不匹配/]
    ]);

    for (const [scenario, expected] of cases) {
        using root = mkdtempDisposableSync(prefix);
        await using acp = new TaskAcp();
        const turn = prepare(root.path, acp, scenario);
        await assert.rejects(performTurn(turn, AbortSignal.timeout(10000)), expected, scenario);
        assert.deepEqual(calls(root.path), ['initialize', 'session/new', 'session/prompt']);
        assert.equal(turn.state.stage, 'plan');
    }
}

test('CodeBuddy 逐次确认 Read，只解析读取完毕后分块返回的最终结果', executeWithRead);
test('ACP 拒绝异常读取或无效的最终结果，保留具体原因且不重发', rejectInvalidReadReply);
test('CodeBuddy 二轮分工以只读提案提交完整正文，允许无需改动文件', secondRoundProposal);
test('CodeBuddy 拒绝纯文本、错误校验码、缺失改动和多个对象，不重发或推进分工', rejectIncompleteProposal);
test('CodeBuddy 提交的文件提案经过校验，整合复审前不写入', proposeFileChange);
test('CodeBuddy 在非读取工具预告时暂停，不回显参数，不采纳后续回复或重发', rejectBlockedTools);
