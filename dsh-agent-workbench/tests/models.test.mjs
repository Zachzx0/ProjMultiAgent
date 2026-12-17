import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { build } from 'esbuild';

await using compiled = mkdtempDisposableSync(join(tmpdir(), 'model-test-build-'));
const outfile = join(compiled.path, 'test.mjs');
await build({
    stdin: {
        resolveDir: import.meta.dirname,
        contents: [
            "export * from '../src/host/models.ts';",
            "export * from '../../agent-workbench/server/cli/acp.ts';",
            "export * from '../../agent-workbench/tests/acp-fixture.ts';",
            "export * from '../../agent-workbench/server/turn.ts';",
            "export * from '../../agent-workbench/server/dialogue.ts';",
            "export * from '../../agent-workbench/server/workflow.ts';"
        ].join('\n')
    },
    bundle: true, format: 'esm', platform: 'node', target: 'node24', outfile
});
const {
    createHostCliFactory, performTurn, requestDialogue, initialExecution, TaskAcp, prepare, calls
} = await import(pathToFileURL(outfile).href);
const signal = new AbortController().signal;

function choice(entry) {

    const { id, revision, models } = entry.config;

    return { id, revision, ...models[0] };
}

class FakeLlm {
    calls = [];

    listings = [];

    behavior = '';

    started = Promise.withResolvers();

    get(name) {

        assert.equal(name, 'llm');

        return this;
    }

    listProviders() {

        return [{ id: 'native', name: 'Native' }, { id: 'acp-team', name: 'Team' }, { id: 'offline', name: 'Offline' }];
    }

    async listModels(provider) {

        this.listings.push(provider);

        if (provider === 'offline') {
            throw new Error('secret');
        }

        const extra = provider === 'native' ? 'second' : 'dsh-acp:current-config';

        return [{ provider, id: 'first' }, { provider, id: extra }];
    }

    async prepareCall(model, cancellation) {

        cancellation.throwIfAborted();
        const config = { ...model };

        if (this.behavior === 'mismatch') {
            config.provider = 'incorrect';
        }

        return { config, stream: this.stream.bind(this) };
    }

    async *stream(request) {

        const { messages, tools, sessionId } = request;
        assert.deepEqual(tools, []);
        assert.equal(sessionId, undefined);
        assert.equal(messages.length, 1);
        const prompt = messages[0].content[0].text;
        this.calls.push(prompt);
        this.started.resolve();

        if (this.behavior === 'wait') {
            await new Promise(this.wait.bind(this, request.signal));
        }

        if (this.behavior === 'tool') {
            yield { type: 'tool-call-delta' };
        }

        const text = this.answer(prompt);
        yield { type: 'reasoning-delta', text: 'unpublished' };
        yield { type: 'text-delta', text };
        yield { type: 'block-end', block: { type: 'text', text } };
        yield { type: 'usage', usage: { inputTokens: 2, outputTokens: 3, cacheReadTokens: 1 } };
        const kind = this.behavior === 'failure' ? 'error' : 'stop';
        yield { type: 'finish', reason: { kind } };
    }

    wait(cancellation, resolve) {

        cancellation.addEventListener('abort', resolve, { once: true });
    }

    answer(prompt) {

        let reply = prompt.split(' ').at(-1);

        if (prompt.includes('\n')) {
            const { proof, question } = JSON.parse(prompt.split('\n').at(-1));
            const payload = { proof, plan: 'plan one', result: 'complete', verdict: 'accept', reason: 'valid' };
            reply = question ? 'direct answer' : JSON.stringify(payload);
        }

        return reply;
    }
}

function discard() {

    // 测试仅断言完整回执。
}

async function mixedTeam() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'model-team-'));
    const llm = new FakeLlm();
    const create = createHostCliFactory(llm);
    const service = create(root.path);
    const local = service.overview().entries;
    await service.refreshHost(signal);
    const entries = service.overview().entries;
    assert.deepEqual(entries.slice(0, local.length), local);
    const [first, second, external, offline] = entries.slice(local.length);
    assert.equal(first.config.source, 'dsh-native');
    assert.equal(external.config.source, 'dsh-acp');
    assert.equal(external.check.bReady, false);
    assert.deepEqual(external.config.models, []);
    assert.match(external.check.message, /只读/);
    assert.match(external.config.name, /Team/);
    assert.doesNotMatch(offline.check.message, /secret/);
    await service.handle('/api/cli/check', external.config, signal);
    assert.deepEqual(llm.listings, ['native', 'offline', 'native', 'offline']);
    const forged = { ...choice(external), provider: 'acp-team', model: 'first' };
    await assert.rejects(service.bindings([choice(first), forged], signal), /不属于此配置/);
    assert.equal(llm.calls.length, 0);
    const team = await service.bindings([choice(first), choice(second)], signal);
    assert.equal(team[0].verification.bPassed, true);
    assert.equal(team[0].verification.bSession, false);
    const author = await service.prepareBinding(structuredClone(team[0]), signal);
    const reviewer = await service.prepareBinding(team[1], signal);
    const state = initialExecution('', { planReviewLimit: 2, codeReviewLimit: 2 });
    const requirement = { title: 'example', content: 'create' };
    const turn = {
        state, team, requirement, savedRoot: root.path, cwd: root.path, limits: {}, onOutput: discard,
        member: 0, binding: author
    };
    const plan = await performTurn(turn, signal);
    assert.equal(plan.message.calls[0].transport, 'dsh-native');
    assert.equal(plan.message.calls[0].inputTokens, 3);
    assert.equal(state.plan, 'plan one');
    const review = await performTurn({ ...turn, member: 1, binding: reviewer }, signal);
    assert.equal(review.review.verdict, 'accept');
    state.stage = 'code';
    await performTurn(turn, signal);
    assert.match(llm.calls.at(-1), /plan one/);
    assert.equal(state.result, 'complete');
    const task = { ...requirement, bindings: team, status: 'ready', events: [] };
    const answer = await requestDialogue(task, reviewer, 1, 'status', 'one', signal, false, false);
    assert.equal(answer.message.text, 'direct answer');
    const restored = create(root.path);
    await restored.initialize(signal);
    await restored.prepareBinding(structuredClone(author), signal);
    assert.equal(llm.listings.includes('acp-team'), false);
    assert.equal(llm.calls.length, 6);
}

async function localReviewer() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'model-local-'));
    const llm = new FakeLlm();
    const service = createHostCliFactory(llm)(root.path);
    const executable = join(root.path, 'model-review.cmd');
    const modules = join(root.path, 'node_modules');
    mkdirSync(modules);
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\local.mjs" %*');
    writeFileSync(join(modules, 'local.mjs'), [
        "import { readFileSync } from 'node:fs';",
        "if (process.argv[2] === '--version') {",
        "    console.log('local 1.0.0');",
        "} else if (process.argv[2] === '--help') {",
        "    console.log('--model');",
        '} else {',
        "    const prompt = readFileSync(0, 'utf8').trim();",
        "    let result = prompt.split(' ').at(-1);",
        "    if (prompt.includes('\\n')) {",
        "        const { proof, plan } = JSON.parse(prompt.split('\\n').at(-1));",
        "        result = JSON.stringify({ proof, verdict: 'accept', reason: plan });",
        '    }',
        '    console.log(JSON.stringify({ result, model: process.argv[3] }));',
        '}'
    ].join('\n'));
    const local = await service.handle('/api/cli/save', {
        id: '', revision: 0, name: 'Local', template: 'custom', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: [], format: 'json', models: [{ provider: 'local', model: 'review' }]
    }, signal);
    await service.refreshHost(signal);
    const native = service.overview().entries.at(-4);
    const hostChoice = choice(native);
    const cliChoice = choice(local);
    assert.throws(service.assertRoles.bind(service, [hostChoice, cliChoice], true), /无法读取项目/);
    assert.throws(service.assertRoles.bind(service, [cliChoice, { ...hostChoice, bExecutor: true }], true), /无法读取项目/);
    service.assertRoles([cliChoice, hostChoice], true);
    assert.equal(llm.calls.length, 0);
    const team = await service.bindings([choice(native), choice(local)], signal);
    const state = initialExecution('', { planReviewLimit: 2, codeReviewLimit: 2 });
    const turn = {
        state, team, requirement: { title: 'title', content: 'content' },
        savedRoot: root.path, cwd: root.path, limits: {}, onOutput: discard
    };
    const author = await service.prepareBinding(team[0], signal);
    const reviewer = await service.prepareBinding(team[1], signal);
    await performTurn({ ...turn, member: 0, binding: author }, signal);
    const result = await performTurn({ ...turn, member: 1, binding: reviewer }, signal);
    assert.equal(result.review.reason, 'plan one');
    assert.equal(result.message.calls[0].transport, 'cli');
    assert.equal(llm.calls.length, 2);
}

async function localCodeBuddy(scenario, expected) {

    using root = mkdtempDisposableSync(join(tmpdir(), 'model-acp-'));
    const service = createHostCliFactory(new FakeLlm())(root.path);
    assert.equal(service.bCodeBuddyAcp, true);
    await using acp = new TaskAcp(undefined, service.bCodeBuddyAcp);
    const turn = prepare(root.path, acp, scenario);
    const saved = await service.handle('/api/cli/save', turn.binding.config, signal);
    let bAdvertised = false;

    for (const { config } of service.overview().entries) {
        if (config.id === saved.config.id) {
            bAdvertised = config.models[0].bCodeBuddyAcp;
        }
    }

    assert.equal(bAdvertised, true);
    const result = performTurn(turn, AbortSignal.timeout(10000));

    if (scenario === 'wrong') {
        await assert.rejects(result, /CLI ACP/);
    } else {
        const { message } = await result;
        assert.equal(message.calls[0].transport, expected);
    }

    const last = expected === 'cli' ? 'cli' : 'session/prompt';
    assert.deepEqual(calls(root.path), ['initialize', 'session/new', last]);
}

async function codeBuddyDefaults() {

    const previous = process.env;

    try {
        process.env = { ...previous };
        delete process.env.AWB_COMMUNICATION;
        await localCodeBuddy('normal', 'acp');
        await localCodeBuddy('read-stream', 'acp');
        await localCodeBuddy('read-progress', 'acp');
        await localCodeBuddy('mode', 'cli');
        await localCodeBuddy('wrong', 'acp');
        process.env.AWB_COMMUNICATION = 'baseline';
        using root = mkdtempDisposableSync(join(tmpdir(), 'model-baseline-'));
        const service = createHostCliFactory(new FakeLlm())(root.path);
        assert.equal(service.bCodeBuddyAcp, false);
    } finally {
        process.env = previous;
    }
}

async function rejectedCall(behavior, expected, count) {

    using root = mkdtempDisposableSync(join(tmpdir(), 'model-failure-'));
    const llm = new FakeLlm();
    llm.behavior = behavior;
    const service = createHostCliFactory(llm)(root.path);
    await service.refreshHost(signal);
    const selected = choice(service.overview().entries.at(-4));
    const controller = new AbortController();
    const pending = service.bindings([selected], controller.signal);

    if (behavior === 'wait') {
        await llm.started.promise;
        controller.abort();
        await assert.rejects(pending, { name: 'AbortError' });
    } else {
        const [binding] = await pending;
        assert.equal(binding.verification.bPassed, false);
        assert.match(binding.verification.message, expected);
    }

    assert.equal(llm.calls.length, count);
}

test('宿主与 CLI 目录并存，跨轮传递材料，复审和定向提问独立，重启可恢复验证', mixedTeam);
test('宿主主办和本地模拟 CLI 协同复审', { skip: process.platform !== 'win32' }, localReviewer);
test('插件默认尝试本机 CodeBuddy ACP，仅在发送前回退，显式保留旧版模式', { skip: process.platform !== 'win32' }, codeBuddyDefaults);
test('绑定服务商不匹配时不发送正文', rejectedCall.bind(null, 'mismatch', /未发送材料/, 0));
test('请求取消后停止，且不重试', rejectedCall.bind(null, 'wait', /取消/, 1));
test('模型发起工具调用时拒绝执行', rejectedCall.bind(null, 'tool', /工具/, 1));
test('响应失败后不重发', rejectedCall.bind(null, 'failure', /未自动重试/, 1));
