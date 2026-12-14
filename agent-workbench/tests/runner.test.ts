import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { codexModel } from '../server/cli/codex.js';
import { decodeOutput } from '../server/cli/decode.js';
import { execute, hasActivity } from '../server/cli/process.js';
import { probeCli, runCli } from '../server/cli/runner.js';
import { performTurn } from '../server/turn.js';
import { advanceReview, initialExecution } from '../server/workflow.js';
import type { CliConfig, CliOptions } from '../shared/cli.js';

const prefix = join(tmpdir(), 'runner fixture ');
const model = { provider: 'fixture', model: 'mock' };
const signal = new AbortController().signal;
const fixture = [
    "const {readFileSync} = require('node:fs');",
    "const {randomUUID} = require('node:crypto');",
    "const args = process.argv.slice(2);",
    "const input = readFileSync(0, 'utf8');",
    "if (args[0] === '--version') {",
    "    console.log('v1');",
    "} else if (args[0] === '--help') {",
    "    console.log('usage');",
    "} else if (args[0] === 'hang') {",
    "    setInterval(console.log, 60000);",
    "} else if (args[0] === 'delayed') {",
    "    console.error('diagnostic');",
    "    console.log('   ');",
    "    setTimeout(console.log, 200, JSON.stringify({text:'done',sessionId:randomUUID(),model:'mock'}));",
    "} else if (args[0] === 'tree') {",
    "    const child = require('node:child_process').spawn(process.execPath, [__filename, 'hang'], {",
    "        stdio: 'ignore', windowsHide: true",
    "    });",
    "    require('node:fs').writeFileSync('child.pid', String(child.pid));",
    "    setInterval(console.log, 60000);",
    "} else if (args[0] === 'flood') {",
    "    console.log('x'.repeat(5000000));",
    "} else if (args[0] === 'fail') {",
    "    console.error('secret credential');",
    "    process.exitCode = 4;",
    "} else if (args[0] === 'unauthorized') {",
    "    console.log(JSON.stringify({is_error:true,result:'not logged in: secret'}));",
    "} else if (args[0] === 'unavailable') {",
    "    const message = \"The 'mock' model is not supported when using Codex with a ChatGPT account.\";",
    "    console.log(JSON.stringify({type:'turn.failed',error:{message}}));",
    "    console.error('private data');",
    "    process.exitCode = 1;",
    "} else if (args[0] === 'buddy') {",
    "    console.error('AuthenticationRequiredError: Authentication required, private data');",
    "    process.stdout.write(input);",
    "} else if (args.includes('--disable-slash-commands')) {",
    "    const prompt = input || args[args.indexOf('-p') + 1];",
    "    let source;",
    "    if (input) {",
    "        source = input.trim().split('\\n').at(-1);",
    "    } else {",
    "        const path = prompt.split('请读取此次材料文件 ').at(-1);",
    "        source = readFileSync(path, 'utf8');",
    "    }",
    "    const packet = JSON.parse(source);",
    "    const reason = JSON.stringify({cwd:process.cwd(),args,packet,prompt});",
    "    const reply = {proof:packet.proof};",
    "    if (packet.stage === 'plan') {",
    "        reply.plan = reason;",
    "    } else if (packet.stage === 'code') {",
    "        reply.result = reason;",
    "        if (packet.project) {",
    "            reply.changes = [{path:'numbers.txt',before:'10 2 2',after:'2 2 10'}];",
    "        }",
    "    } else {",
    "        reply.verdict = 'accept';",
    "        reply.reason = reason;",
    "    }",
    "    const resume = args.indexOf('--conversation');",
    "    const id = resume < 0 ? randomUUID() : args[resume + 1];",
    "    console.log(JSON.stringify({conversation_id:id,status:'SUCCESS',model:'mock',response:JSON.stringify(reply)}));",
    "} else if (args[0] === 'agy') {",
    "    const {join} = require('node:path');",
    "    const resume = args.indexOf('--conversation');",
    "    const id = resume < 0 ? randomUUID() : args[resume + 1];",
    "    const dir = join(process.env.USERPROFILE, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');",
    "    require('node:fs').mkdirSync(dir, { recursive: true });",
    "    const record = { status:'DONE', created_at:new Date().toISOString() };",
    "    const user = { ...record, step_index:0, source:'USER_EXPLICIT', type:'USER_INPUT' };",
    "    const reply = { ...record, step_index:1, source:'MODEL', type:'PLANNER_RESPONSE', content:input, model:'reported' };",
    "    let steps = [user,reply];",
    "    if (resume >= 0) {",
    "        const old = new Date(Date.now() - 60000).toISOString();",
    "        steps = [",
    "            {...user,created_at:old}, {...reply,created_at:old,content:'earlier'},",
    "            {...user,step_index:2}, {...record,step_index:3,source:'SYSTEM',type:'SYSTEM_MESSAGE',content:'notice'},",
    "            {...reply,step_index:4}",
    "        ];",
    "    }",
    "    require('node:fs').writeFileSync(join(dir, 'transcript.jsonl'), steps.map(JSON.stringify).join('\\n') + '\\n');",
    "    console.log(JSON.stringify({conversation_id:id,response:input}));",
    "} else {",
    "    const command = args.indexOf('exec');",
    "    const resume = command >= 0 ? command + 1 : 0;",
    "    const sessionId = args[resume] === 'resume' ? args[resume + 1] : randomUUID();",
    "    console.log(JSON.stringify({text: JSON.stringify({input,args}),sessionId,model: 'mock'}));",
    "}"
].join('\n');

function prepare(root: string): CliConfig {

    const folder = join(root, 'node_modules', 'fake', 'bin');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'fake'), fixture);
    const executable = join(root, 'fake.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fake\\bin\\fake" %*');

    return {
        id: '', revision: 0, template: 'custom', name: 'Fixture', executable,
        versionArgs: ['--version'], helpArgs: ['--help'], format: 'json',
        runArgs: ['run', '--model', '{model}', '--provider', '{provider}', '{prompt}'],
        resumeArgs: ['resume', '{session}', '--model', '{model}'], models: [model]
    };
}

async function isolateSessions(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    const probe = await probeCli(config, root.path, signal);
    assert.deepEqual(probe, { version: 'v1', help: 'usage' });

    const prompt = '你 & | "好" %PATH% ^ > \n{session} {model}';
    const [first, second] = await Promise.all([
        runCli(config, model, root.path, prompt, '', signal),
        runCli(config, model, root.path, '第二个', '', signal)
    ]);

    assert.notEqual(first.sessionId, second.sessionId);
    assert.equal(first.actualModel, 'mock');
    assert.deepEqual(JSON.parse(first.text), {
        input: '', args: ['run', '--model', 'mock', '--provider', 'fixture', prompt]
    });

    const [left, right] = await Promise.all([
        runCli(config, model, root.path, 'A', first.sessionId, signal),
        runCli(config, model, root.path, 'B\n', second.sessionId, signal)
    ]);

    assert.equal(left.sessionId, first.sessionId);
    assert.equal(right.sessionId, second.sessionId);
    assert.equal(JSON.parse(left.text).input, 'A\n');
    assert.equal(JSON.parse(right.text).input, 'B\n');
}

async function rejectBadInputs(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);

    config.resumeArgs = ['run', '{session}'];
    await assert.rejects(runCli(config, model, root.path, 'a', 's', signal), /指定会话/);
    config.resumeArgs = ['resume', '--last'];
    await assert.rejects(runCli(config, model, root.path, 'a', 's', signal));

    config.resumeArgs = [];
    await assert.rejects(runCli(config, model, root.path, 'a', 's', signal), /未配置/);
    await assert.rejects(runCli(config, model, root.path, '--bypass', '', signal), /短横线/);
    config.versionArgs = ['run'];
    await assert.rejects(probeCli(config, root.path, signal));
    config.versionArgs = ['--version'];
    writeFileSync(config.executable, 'echo %*');
    await assert.rejects(probeCli(config, root.path, signal), /路径不可用/);

    config.executable = 'fake.cmd';
    await assert.rejects(probeCli(config, root.path, signal));
}

interface OptionCase {
    template: string;

    options: CliOptions;

    args: string[];
}

async function passTaskOptions(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    config.runArgs = ['exec', '--model', '{model}'];
    config.resumeArgs = ['exec', 'resume', '{session}', '--model', '{model}'];
    const cases: OptionCase[] = [
        {
            template: 'codex', options: { bFast: true, effort: 'xhigh' },
            args: ['-c', 'service_tier="fast"', '-c', 'model_reasoning_effort="xhigh"']
        },
        { template: 'codex', options: { bFast: false }, args: ['-c', 'service_tier="default"'] },
        {
            template: 'claude', options: { bFast: false, effort: 'high' },
            args: ['--settings', '{"fastMode":false}', '--effort', 'high']
        },
        { template: 'claude', options: { bFast: true }, args: ['--settings', '{"fastMode":true}'] },
        {
            template: 'codebuddy', options: { effort: 'medium' },
            args: ['--settings', '{"reasoningEffort":"medium"}']
        },
        { template: 'antigravity', options: { effort: 'low' }, args: ['--effort', 'low'] }
    ];

    for (const row of cases) {
        config.template = row.template;
        const defaults = await runCli(config, model, root.path, 'default', '', signal);
        const first = await runCli(config, model, root.path, 'first', '', signal, undefined, row.options);
        const resumed = await runCli(config, model, root.path, 'next', first.sessionId, signal, undefined, row.options);

        assert.deepEqual(JSON.parse(defaults.text), { input: 'default\n', args: ['exec', '--model', 'mock'] });
        assert.deepEqual(JSON.parse(first.text), { input: 'first\n', args: [...row.args, 'exec', '--model', 'mock'] });
        assert.deepEqual(JSON.parse(resumed.text), {
            input: 'next\n', args: [...row.args, 'exec', 'resume', first.sessionId, '--model', 'mock']
        });
        assert.equal(resumed.sessionId, first.sessionId);
    }
}

async function rejectTaskOptions(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);

    await assert.rejects(runCli(config, model, root.path, 'a', '', signal, undefined, { bFast: true }), /Fast/);

    config.template = 'codex';
    const options = { effort: 'high --dangerously-bypass-approvals-and-sandbox' };
    await assert.rejects(runCli(config, model, root.path, 'a', '', signal, undefined, options), /能力等级/);

    config.template = 'claude';
    config.resumeArgs.push('--effort', 'low');
    await assert.rejects(runCli(config, model, root.path, 'a', '', signal, undefined, { effort: 'high' }), /能力等级/);
}

async function refreshCodexCapabilities(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    config.template = 'codex';
    config.runArgs = ['exec', '--model', '{model}'];
    config.resumeArgs = ['exec', 'resume', '{session}'];
    const target = { provider: 'OpenAI', model: 'gpt-test' };
    const options = { bFast: true, effort: 'ultra' };
    const directory = join(root.path, '.codex');
    mkdirSync(directory);
    const path = join(directory, 'models_cache.json');
    const row = {
        slug: target.model, service_tiers: [{ id: 'priority' }],
        supported_reasoning_levels: [{ effort: 'ultra' }]
    };
    const previous = process.env;

    try {
        process.env = { ...previous, USERPROFILE: root.path };
        writeFileSync(path, JSON.stringify({ models: [row] }));
        const first = await runCli(config, target, root.path, 'first', '', signal, undefined, options);
        const resume = runCli.bind(null, config, target, root.path, 'next', first.sessionId, signal, undefined, options);

        writeFileSync(path, JSON.stringify({ models: [{ ...row, service_tiers: [] }] }));
        await assert.rejects(resume(), /Fast/);

        writeFileSync(path, JSON.stringify({ models: [{ ...row, supported_reasoning_levels: [{ effort: 'high' }] }] }));
        await assert.rejects(resume(), /能力等级/);
    } finally {
        process.env = previous;
    }
}

async function probeHarness(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    const bin = join(root.path, 'apps', 'cli', 'src');
    const esm = join(root.path, 'node_modules', 'tsx', 'dist', 'esm');
    const loader = join(esm, 'index.mjs');
    const tsconfig = join(root.path, 'tsconfig.json');

    mkdirSync(bin, { recursive: true });
    mkdirSync(esm, { recursive: true });
    writeFileSync(loader, 'export {};');
    writeFileSync(tsconfig, '{}');
    writeFileSync(join(bin, 'bin.ts'), 'console.log(process.env.TSX_TSCONFIG_PATH, process.argv[2]);');

    config.template = 'dsh';
    config.executable = join(root.path, 'dsh.cmd');
    const lines = [
        'set "DSH_ROOT=' + root.path + '"',
        'set "DSH_BIN=%DSH_ROOT%\\apps\\cli\\src\\bin.ts"',
        'set "TSX_LOADER=' + pathToFileURL(loader).href + '"',
        'set "TSX_TSCONFIG_PATH=%DSH_ROOT%\\tsconfig.json"',
        'node --import "%TSX_LOADER%" "%DSH_BIN%" %*'
    ];
    writeFileSync(config.executable, lines.join('\r\n'));

    const probe = await probeCli(config, root.path, signal);
    assert.equal(probe.version, tsconfig + ' --version');
    assert.equal(probe.help, tsconfig + ' --help');

    lines[1] = 'set "DSH_BIN=other.ts"';
    writeFileSync(config.executable, lines.join('\r\n'));
    await assert.rejects(probeCli(config, root.path, signal), /路径不可用/);
}

async function verifyLaunchFailures(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const { executable } = prepare(root.path);
    const missingFile = join(root.path, 'secret.exe');
    const missingDirectory = join(root.path, 'secret-project');

    await assert.rejects(execute(missingFile, ['secret'], root.path, 'private input', signal, 5000), {
        message: 'CLI 可执行文件未找到，请检查安装位置并更新 CLI 路径'
    });

    await assert.rejects(execute(executable, [], missingDirectory, 'private input', signal, 5000), {
        message: 'CLI 工作目录不存在或无法访问，请检查项目路径和访问权限'
    });
}

async function boundRuns(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const { executable } = prepare(root.path);

    await assert.rejects(execute(executable, ['fail'], root.path, '', signal, 5000), /^Error: CLI 执行失败（退出码 4）$/);
    await assert.rejects(execute(executable, ['flood'], root.path, '', signal, 5000), /大小/);
    await assert.rejects(execute(executable, ['hang'], root.path, '', signal, 250), /CLI 运行超时（总时限 250 毫秒/);
    await assert.rejects(execute(executable, ['hang'], root.path, '', signal, 5000, false, undefined, 250), /空闲时限 250 毫秒/);
    await assert.rejects(execute(executable, ['hang'], root.path, '', AbortSignal.abort(), 5000), /取消/);

    const output = await execute(executable, ['unauthorized'], root.path, '', signal, 5000);
    assert.throws(decodeOutput.bind(null, 'claude', output), /^Error: CLI 尚未登录或凭据无效$/);
}

async function verifyDiagnostics(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    const codex = { ...config, template: 'codex', format: 'codex', runArgs: ['unavailable', '--model', '{model}'] };
    await assert.rejects(runCli(codex, model, root.path, 'test', '', signal), {
        message: 'CLI 当前 ChatGPT 登录方式不支持此 Codex 模型，请调整模型后重新验证'
    });

    const buddy = { ...config, template: 'codebuddy', format: 'claude', runArgs: ['buddy', '--model', '{model}'] };

    for (const prompt of ['', 'bad-json']) {
        await assert.rejects(runCli(buddy, model, root.path, prompt, '', signal), {
            message: 'CLI CodeBuddy 需要登录，请在 CodeBuddy 中执行 /login，确认所选模型可用后重新验证'
        });
    }

    const json = JSON.stringify({ result: 'ok', model: 'mock', session_id: 'test' });
    const result = await runCli(buddy, model, root.path, json, '', signal);
    assert.deepEqual(result, { text: 'ok', sessionId: 'test', actualModel: 'mock' });
    const claude = { ...buddy, template: 'claude' };
    await assert.rejects(runCli(claude, model, root.path, '', '', signal), /需要有效 JSON/);
}

async function verifyAntigravitySession(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    const agy = { ...config, template: 'antigravity', runArgs: ['agy', '--model', '{model}'] };
    const previous = process.env;

    try {
        process.env = { ...previous, USERPROFILE: root.path };
        const result = await runCli(agy, model, root.path, 'check', '', signal);
        assert.equal(result.actualModel, 'reported');
        assert.notEqual(result.actualModel, model.model);
        assert.equal(result.text.trim(), 'check');

        agy.resumeArgs = [...agy.runArgs, '--conversation', '{session}'];
        const next = await runCli(agy, model, root.path, 'continue', result.sessionId, signal);
        assert.equal(next.sessionId, result.sessionId);
        assert.equal(next.actualModel, 'reported');
        assert.equal(next.text.trim(), 'continue');
    } finally {
        process.env = previous;
    }
}

function antigravityTurn(root: string, member: number) {

    const config = prepare(root);
    config.template = 'antigravity';
    const verification = { ...model, actualModel: 'mock', bPassed: true, bSession: true, checkedAt: '', message: '' };
    const binding = { config, verification, effort: 'xhigh' };
    const state = initialExecution(root, { planReviewLimit: 3, codeReviewLimit: 3 });
    const requirement = { title: '排序测试', content: '保留重复值' };

    return {
        state, binding, requirement, member, cwd: root, savedRoot: join(root, 'Saved'),
        limits: { totalMs: 15000, idleMs: 0 }, onOutput: hasActivity
    };
}

async function authorAntigravityTask(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const path = join(root.path, 'numbers.txt');
    writeFileSync(path, '10 2 2');

    for (const bFile of [true, false]) {
        const turn = antigravityTurn(root.path, 0);
        const { state, binding } = turn;
        const { config } = binding;
        const args = ['--mode', 'plan', '--output-format', 'json', '--model', '{model}'];
        config.runArgs = bFile ? [...args, '-p', '{prompt}'] : args;
        config.resumeArgs = [...config.runArgs, '--conversation', '{session}'];
        const original = structuredClone(binding);

        await performTurn(turn, signal);
        const session = state.authorSession;
        assert.ok(session);
        assert.equal(state.stage, 'plan_review');
        const first = JSON.parse(state.plan);
        assert.equal(first.packet.project, '');
        assert.equal(first.packet.requirement, turn.requirement.content);
        assert.equal(first.cwd, root.path);
        assert.equal(first.args.includes('--conversation'), false);
        assert.match(first.prompt, /不要列目录、查看项目、运行命令/);
        assert.ok(!first.args.join(' ').includes(turn.requirement.content));

        if (bFile) {
            assert.match(first.prompt, /read_file/);
        } else {
            assert.match(first.prompt, /不调用工具/);
        }

        const review = { member: 1, reviewer: '模拟复审', verdict: 'revise', reason: '补充负数样例' };
        advanceReview(state, review, 2);
        await performTurn(turn, signal);
        const revised = JSON.parse(state.plan);
        assert.equal(revised.packet.round, 2);
        assert.deepEqual(revised.packet.reviews, [review]);
        assert.equal(revised.packet.project, '');
        assert.equal(state.authorSession, session);

        advanceReview(state, { ...review, verdict: 'accept' }, 2);
        await performTurn(turn, signal);
        const code = JSON.parse(state.result);
        assert.equal(code.packet.project, root.path);
        assert.equal(code.packet.plan, state.plan);
        assert.match(code.prompt, /read_file/);
        assert.match(code.prompt, /不要列目录或运行终端命令/);
        assert.equal(state.stage, 'code_review');
        assert.equal(state.authorSession, session);
        assert.equal(state.changes[0].after, '2 2 10');
        assert.equal(readFileSync(path, 'utf8'), '10 2 2');
        assert.deepEqual(binding, original);

        for (const record of [first, revised, code]) {
            assert.equal(record.cwd, root.path);
            assert.deepEqual(record.args.slice(0, 5), ['--disable-slash-commands', '--effort', 'xhigh', '--mode', 'plan']);

            if (record !== first) {
                assert.deepEqual(record.args.slice(-2), ['--conversation', session]);
            }
        }
    }
}

async function reviewAntigravityPlan(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const turn = antigravityTurn(root.path, 2);
    const { state, binding, requirement } = turn;
    const { config } = binding;
    state.authorSession = 'saved';
    state.plan = '仅在材料里出现的排序方案';

    for (const stage of ['plan_review', 'code_review']) {
        state.stage = stage;

        if (stage === 'code_review') {
            for (let index = 0; index < 13; index++) {
                state.changes.push({ path: `new-${index}.txt`, before: '', after: `content-${index}`, digest: '' });
            }
        }

        for (const bFile of [true, false]) {
            const args = ['--mode', 'plan', '--output-format', 'json', '--model', '{model}'];
            config.runArgs = bFile ? [...args, '-p', '{prompt}'] : args;
            const original = structuredClone({ state, binding });
            const { review } = await performTurn(turn, signal);
            assert.ok(review);
            assert.equal(review.member, 2);
            assert.deepEqual({ state, binding }, original);
            const record = JSON.parse(review.reason);
            assert.deepEqual(record.args.slice(0, 5), ['--disable-slash-commands', '--effort', 'xhigh', '--mode', 'plan']);
            assert.equal(record.packet.plan, state.plan);
            assert.equal(record.packet.requirement, requirement.content);
            assert.ok(!record.args.join(' ').includes(state.plan));

            if (stage === 'plan_review') {
                assert.equal(record.packet.project, '');
                assert.doesNotMatch(record.prompt, /尚未写入磁盘/);
                assert.notEqual(record.cwd, root.path);
                assert.equal(existsSync(record.cwd), false);

                if (bFile) {
                    assert.ok(record.prompt.endsWith(join(record.cwd, 'request.json')));
                } else {
                    assert.match(record.prompt, /直接根据下方材料/);
                }
            } else {
                assert.equal(record.packet.project, root.path);
                assert.equal(record.cwd, root.path);
                assert.match(record.prompt, /尚未写入磁盘/);
                assert.match(record.prompt, /新增文件.*after.*不要读取/);
                assert.match(record.prompt, /材料不足.*revise/);
                assert.deepEqual(record.packet.changes, state.changes);
                assert.equal(existsSync(join(root.path, 'new-0.txt')), false);
            }
        }
    }
}

async function verifyUnlimitedModel(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    const onActivity = mock.fn();
    const onOutput = mock.fn(hasActivity);
    const limits = { totalMs: 100, idleMs: 50, onActivity };

    assert.equal(hasActivity(Buffer.from('  进度\n'), false), true);
    assert.equal(hasActivity(Buffer.from('  \t\r\n'), false), false);
    assert.equal(hasActivity(Buffer.from('secret credential'), true), false);

    config.runArgs[0] = 'delayed';
    const result = await runCli(config, model, root.path, 'a', '', signal, onOutput, {}, limits);
    assert.equal(result.text, 'done');
    assert.ok(onOutput.mock.callCount() >= 2);
    assert.equal(onActivity.mock.callCount(), 1);

    config.runArgs[0] = 'hang';
    const controller = new AbortController();
    const pending = runCli(config, model, root.path, 'b', '', controller.signal, onOutput, {}, limits);
    const cancel = setTimeout(controller.abort.bind(controller), 300);

    try {
        await assert.rejects(pending, /CLI 已取消/);
        assert.equal(onActivity.mock.callCount(), 1);
    } finally {
        clearTimeout(cancel);
    }
}

async function cancelAfterReminder(context: TestContext): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const config = prepare(root.path);
    config.runArgs[0] = 'hang';
    const notices: number[] = [];
    const limits = { totalMs: 100, idleMs: 50, onReminder: notices.push.bind(notices) };
    const controller = new AbortController();
    const clock = context.mock.timers;
    clock.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    const pending = runCli(config, model, root.path, 'a', '', controller.signal, undefined, {}, limits);

    try {
        clock.tick(10 * 60000);
        assert.deepEqual(notices, [10]);
    } finally {
        controller.abort();
        await assert.rejects(pending, /CLI 已取消/);
    }

    clock.tick(180 * 60000);
    assert.deepEqual(notices, [10, 0]);
}

async function cancelTree(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const { executable } = prepare(root.path);
    const abort = AbortSignal.timeout(1500);

    await assert.rejects(execute(executable, ['tree'], root.path, '', abort, 5000, false, undefined, 3000), /取消/);

    const pid = Number(readFileSync(join(root.path, 'child.pid'), 'utf8'));
    assert.throws(process.kill.bind(process, pid, 0), { code: 'ESRCH' });
}

function verifyOutput(): void {

    const jsonl = [
        '{"type":"thread.started","thread_id":"abc"}',
        '{"type":"item.completed","item":{"type":"agent_message","text":"first"}}',
        '{"type":"item.completed","item":{"type":"agent_message","text":"model=mock"}}',
        '{"type":"turn.completed"}'
    ].join('\r\n');

    assert.deepEqual(decodeOutput('codex', jsonl), { sessionId: 'abc', text: 'model=mock', actualModel: '' });
    assert.throws(decodeOutput.bind(null, 'codex', jsonl + '\n{"type":"turn.failed"}'), /失败/);
    assert.throws(decodeOutput.bind(null, 'json', 'secret'), /^Error: CLI 输出格式错误，需要有效 JSON$/);

    const claude = '{"result":"ok","session_id":"s","modelUsage":{"x":{}}}';
    assert.deepEqual(decodeOutput('claude', claude), { sessionId: 's', text: 'ok', actualModel: 'x' });
    const gemini = '{"response":"ok","session_id":"g","stats":{"models":{"x":{},"y":{}}}}';
    assert.deepEqual(decodeOutput('gemini', gemini), { sessionId: 'g', text: 'ok', actualModel: '' });
    const antigravity = '{"response":"ok","conversation_id":"a","model":"q"}';
    assert.deepEqual(decodeOutput('json', antigravity), { sessionId: 'a', text: 'ok', actualModel: 'q' });
    assert.deepEqual(decodeOutput('text', ' ok '), { sessionId: '', text: 'ok', actualModel: '' });
}

function verifyCodeBuddy(): void {

    const alias = { requestModelId: 'hy4flash-free' };
    const providerData = { ...alias, model: 'hy4-flash-free' };
    const message = { type: 'message', role: 'assistant', sessionId: 's', providerData, text: 'ignored' };
    const last = { type: 'result', subtype: 'success', is_error: false, result: 'echo', session_id: 's' };
    const other = { ...message, providerData: { model: 'other' } };
    const source = JSON.stringify([
        { ...other, type: 'event' }, { ...other, role: 'user' }, message, message, last
    ]);

    assert.deepEqual(decodeOutput('claude', source), { text: 'echo', sessionId: 's', actualModel: 'hy4-flash-free' });
    const missingModel = JSON.stringify([{ ...message, providerData: alias }, { ...last, model: 'ignored' }]);
    assert.equal(decodeOutput('claude', missingModel).actualModel, '');

    for (const events of [
        [], [last], [message, last, message], [message, other, last],
        [message, { ...last, session_id: 'other' }], [message, { ...last, session_id: '' }],
        [message, { ...last, subtype: 'failure' }], [message, { ...last, is_error: true }],
        [message, { ...last, is_error: undefined }], [message, { ...last, result: 123 }]
    ]) {
        assert.throws(decodeOutput.bind(null, 'claude', JSON.stringify(events)), /^Error: CLI /);
    }
}

function verifyCodexRecovery(): void {

    const opening = '{"type":"thread.started","thread_id":"abc"}\n{"type":"turn.started"}\n';
    const reconnect = '{"type":"error","message":"Reconnecting 1/5... timed out"}\n';
    const partial = opening + reconnect.repeat(4)
        + '{"type":"item.completed","item":{"type":"agent_message","text":"first"}}\n'
        + '{"type":"item.completed","item":{"type":"agent_message","text":"echo"}}\n';
    const completed = '{"type":"turn.completed"}';

    assert.deepEqual(decodeOutput('codex', partial + completed), { sessionId: 'abc', text: 'echo', actualModel: '' });
    assert.throws(decodeOutput.bind(null, 'codex', partial), /未完成/);
    assert.throws(decodeOutput.bind(null, 'codex', partial + '{"type":"turn.failed"}'), /失败/);
    assert.throws(decodeOutput.bind(null, 'codex', partial + '{"type":"turn.started"}\n' + completed), /未完成/);
    assert.throws(decodeOutput.bind(null, 'codex', partial + completed + '\n' + reconnect), /结束后/);

    for (const failure of [
        '{"type":"error","message":"timed out"}',
        '{"type":"error","message":"Failed Reconnecting"}',
        '{"type":"error","message":"Reconnecting","success":false}',
        '{"type":"turn.failed","message":"Reconnecting"}'
    ]) {
        assert.throws(decodeOutput.bind(null, 'codex', partial + failure + '\n' + completed), /失败/);
    }
}

async function verifyTurn(): Promise<void> {

    using root = mkdtempDisposableSync(prefix);
    const previous = process.env.CODEX_HOME;
    process.env.CODEX_HOME = root.path;

    try {
        const id = randomUUID();
        const timestamp = new Date().toISOString();
        const day = timestamp.slice(0, 10);
        const folder = join(root.path, 'sessions', ...day.split('-'));
        const file = join(folder, 'rollout-' + day + 'T12-00-00-' + id + '.jsonl');
        const entry = { timestamp, type: 'turn_context', payload: { model: 'model-1' } };
        mkdirSync(folder, { recursive: true });
        writeFileSync(file, JSON.stringify(entry) + '\n');

        assert.equal(await codexModel(id, Date.parse(timestamp) - 1), 'model-1');
        assert.equal(await codexModel(id, Date.parse(timestamp) + 1000), '');
        assert.equal(await codexModel(randomUUID(), Date.parse(timestamp)), '');
    } finally {
        if (previous === undefined) {
            delete process.env.CODEX_HOME;
        } else {
            process.env.CODEX_HOME = previous;
        }
    }
}

test('CLI 只探测版本和帮助，原样传参，两组任务并行独立续接', isolateSessions);
test('拒绝续接串话、选项注入和无法识别的包装脚本', rejectBadInputs);
test('各 CLI 将独立任务选项传给新会话与续接，省略时保留原参数', passTaskOptions);
test('执行 CLI 前拒绝不支持的选项、参数注入与重复配置', rejectTaskOptions);
test('Codex 续接前重新检查本机模型缓存，拒绝已失效的 Fast 或能力等级', refreshCodexCapabilities);
test('仅按固定路径解释 DSH 包装的启动入口与配置', probeHarness);
test('CLI 启动失败区分缺失的程序和工作目录，保留脱敏提示', verifyLaunchFailures);
test('CLI 中断、超时、输出上限和脱敏诊断', boundRuns);
test('Codex 拒绝当前登录方式及 CodeBuddy 错误流登录提示均脱敏，成功结果优先', verifyDiagnostics);
test('Antigravity 缺少顶层模型时核对本轮响应，不以传入的模型标识代替', verifyAntigravitySession);
test('Antigravity 主办仅按材料制定和修订方案，在原目录续接同一会话并核对候选改动', authorAntigravityTask);
test('Antigravity 方案复审隔离材料，成果复审保留项目目录，两者都保留 plan 权限并关闭命令展开', reviewAntigravityPlan);
test('模型超过旧时限仍能返回并上报有效输出，无输出时仍可手动取消', verifyUnlimitedModel);
test('模型进程静默提醒后手动取消，关闭进程并清除提醒', cancelAfterReminder);
test('取消父进程时终止模拟 CLI 的子进程', cancelTree);
test('解析各 CLI 的结构化结果，忽略正文中的模型声明', verifyOutput);
test('CodeBuddy 仅采信终末结果及同会话助手的实际模型', verifyCodeBuddy);
test('Codex 明确重连后须在原轮完成，其他错误始终阻断', verifyCodexRecovery);
test('Codex 仅采信对应会话当前轮次的 turn_context', verifyTurn);
