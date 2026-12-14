import assert from 'node:assert/strict';
import childProcess, { type SpawnOptions } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { validateConfig } from '../server/cli/config.js';
import { parseHarnessProfile } from '../server/cli/dsh.js';
import { runCli } from '../server/cli/runner.js';
import { CliService } from '../server/cli/service.js';
import { failureMessage } from '../server/cli/decode.js';
import { desktopHarnessCommand } from '../server/cli/desktop-launchers.js';
import { discoverableEntry } from '../server/cli/process.js';
import { CliRegistry } from '../server/cli/registry.js';

const prefix = join(tmpdir(), 'workbench-desktop-launchers-');
const launch = childProcess.spawn;
const profile = [
    '- id: unrelated',
    '    model: ignore-me',
    '- id: agent-default-model',
    "  name: '@deepseek-ai/dsh-agent-default-model'",
    '  config:',
    '    provider: deepseek-official',
    '    model: demo-flash',
    '- id: credentials',
    "  name: '@deepseek-ai/dsh-credentials-local'",
    '  disabled: true',
    '- id: llm-deepseek',
    "  name: '@deepseek-ai/dsh-llm-deepseek-api-key'",
    '- id: permission',
    "  name: '@deepseek-ai/dsh-permission-presets'",
    '  config:',
    '    presets:',
    '      read-only:',
    '        sandbox: read-only',
    '        approval: ask',
    '',
].join('\r\n');
const desktopAgy = ['.gemini', 'bin', 'agy.exe'];
const harness = ['Programs', 'DeepSeek Harness'];
const desktopDsh = [...harness, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'];
const harnessArchive = [...harness, 'resources', 'app.asar'];
const harnessScript = [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'set "ELECTRON_RUN_AS_NODE=1"',
    String.raw`"%~dp0..\..\..\..\DeepSeek Harness.exe" --expose-internals "%~dp0..\..\..\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js" %*`,
    'exit /b %errorlevel%',
    '',
].join('\r\n');

function isolated(run: (root: string) => void): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const previous = process.env;

    try {
        process.env = {
            ...previous,
            PATH: join(root, 'npm'),
            USERPROFILE: root,
            LOCALAPPDATA: root,
            APPDATA: root,
            ProgramFiles: root,
        };
        run(root);
    } finally {
        process.env = previous;
    }
}

function installDesktopHarness(root: string): void {

    const launcher = join(root, ...desktopDsh);
    mkdirSync(dirname(launcher), { recursive: true });
    writeFileSync(launcher, harnessScript);
    writeFileSync(join(root, ...harness, 'DeepSeek Harness.exe'), '');
    writeFileSync(join(root, ...harnessArchive), '');
}

function probeFixture(file: string, args: string[], options: SpawnOptions) {

    assert.equal(file, join(process.env.LOCALAPPDATA ?? '', ...harness, 'DeepSeek Harness.exe'));
    const command = args.slice(2).join(' ');
    let output = '';

    if (command === '--version') {
        output = '0.2.2-rc.5';
    } else if (command === 'headless --help') {
        output = '--json --permission-mode --approval-policy --session-id';
    } else {
        assert.equal(command, '--profile headless --dump-config');
        output = process.env.FIXTURE_PROFILE ?? profile;
    }

    return launch(process.execPath, ['-e', 'console.log(process.env.FIXTURE_OUTPUT)'], {
        ...options, env: { ...options.env, FIXTURE_OUTPUT: output }
    });
}

async function scanHarness(context: TestContext): Promise<void> {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const previous = process.env;
    const signal = new AbortController().signal;
    const mock = context.mock.method(childProcess, 'spawn', probeFixture);
    syncBuiltinESMExports();

    try {
        process.env = {
            ...previous, PATH: root, APPDATA: root, LOCALAPPDATA: root, USERPROFILE: root, ProgramFiles: root,
            DSH_HOME: root, DEEPSEEK_API_KEY: '', FIXTURE_PROFILE: profile
        };

        const service = new CliService(root);
        const registry = new CliRegistry(root);
        installDesktopHarness(root);
        process.env.FIXTURE_PROFILE = profile.replace('dsh-credentials-local', 'unknown');
        const unsupported = (await service.scan(signal)).entries[0];
        assert.equal(unsupported.config.format, 'text');
        assert.equal(unsupported.check.bReady, false);
        process.env.FIXTURE_PROFILE = profile;
        const missing = (await service.scan(signal)).entries[0];
        assert.equal(missing.check.bReady, false);
        assert.match(missing.check.message, /密钥/);
        assert.equal(missing.config.format, 'dsh');
        assert.deepEqual(missing.config.models, [{ provider: 'deepseek-official', model: 'demo-flash' }]);

        const { id, revision, models } = missing.config;
        const selected = models[0];
        writeFileSync(join(root, '.credentials.yaml'), 'fixture-only');
        const ready = (await service.scan(signal)).entries[0];
        assert.equal(ready.check.bReady, true);
        assert.equal(ready.config.id, id);
        assert.equal(ready.config.revision, revision);
        assert.deepEqual(ready.config.helpArgs, ['headless', '--help']);
        assert.deepEqual(ready.config.runArgs, ['headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'never', '-']);
        assert.throws(validateConfig.bind(null, { ...ready.config, runArgs: ['headless'] }), /只读/);
        assert.throws(validateConfig.bind(null, { ...ready.config, template: 'custom' }), /专用/);
        assert.throws(validateConfig.bind(null, { ...ready.config, resumeArgs: ['--session-id', '{session}'] }), /只读/);

        registry.verified(id, revision, {
            ...selected, actualModel: selected.model, bPassed: true, bSession: true, checkedAt: 'now', message: 'ok'
        });
        assert.equal((await service.scan(signal)).entries[0].verifications.length, 1);

        process.env.FIXTURE_PROFILE = profile.replace('demo-flash', 'demo-pro');
        await assert.rejects(runCli(ready.config, selected, root, 'private', '', signal), /与绑定不一致/);
        const changed = (await service.scan(signal)).entries[0];
        assert.equal(changed.config.models[0].model, 'demo-pro');
        assert.equal(changed.config.revision, revision + 1);
        assert.deepEqual(changed.verifications, []);
    } finally {
        process.env = previous;
        mock.mock.restore();
        syncBuiltinESMExports();
    }
}

function rejectUnsafeProfiles(): void {

    assert.throws(parseHarnessProfile.bind(null, profile + profile), /重复/);
    assert.match(parseHarnessProfile(profile + '      read-only:\n        sandbox: workspace-write\n').issue, /只读/);
    assert.match(parseHarnessProfile(profile.replace('sandbox: read-only', 'sandbox: workspace-write')).issue, /只读/);
    assert.match(parseHarnessProfile(profile.replace('    model: demo-flash', '')).issue, /默认/);
    assert.throws(parseHarnessProfile.bind(null, profile.replace('demo-flash', '!!js getModel()')));
}

test('扫描桌面版 Harness 自动绑定默认模型，重复扫描保留验证，切换模型后阻止旧调用', scanHarness);
test('Harness 非只读预设、动态表达式和缺失或重复的模型配置不能自动通过', rejectUnsafeProfiles);

function installLaunchers(root: string): void {

    const launcher = join(root, ...desktopAgy);
    mkdirSync(dirname(launcher), { recursive: true });
    writeFileSync(launcher, '');
    installDesktopHarness(root);

    const npm = join(root, 'npm');
    mkdirSync(npm);
    writeFileSync(join(npm, 'agy.cmd'), [
        '@echo off',
        String.raw`"%USERPROFILE%\.gemini\bin\agy.exe" %*`,
        'exit /b %ERRORLEVEL%',
        '',
    ].join('\r\n'));
    writeFileSync(join(npm, 'dsh.cmd'), [
        '@echo off',
        'setlocal',
        String.raw`call "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" %*`,
        'exit /b %ERRORLEVEL%',
        '',
    ].join('\r\n'));
}

function verifyDesktopPreference(root: string): void {

    installLaunchers(root);
    const registry = new CliRegistry(root);
    const initial = registry.overview();

    assert.equal(initial.entries.length, 2);
    const [agy, dsh] = initial.entries;
    assert.equal(agy.config.template, 'antigravity');
    assert.equal(agy.config.executable, join(root, ...desktopAgy));
    assert.equal(dsh.config.template, 'dsh');
    assert.equal(dsh.config.executable, join(root, ...desktopDsh));
    assert.deepEqual(registry.scan(), initial);
}

function verifySavedLaunchers(root: string): void {

    const registry = new CliRegistry(root);
    installLaunchers(root);
    const agy = registry.suggest(join(root, 'npm', 'agy.cmd')).config;
    const dsh = registry.suggest(join(root, 'npm', 'dsh.cmd')).config;
    const savedAgy = registry.save({
        ...agy,
        name: '自定义 Antigravity',
        models: [{ provider: 'Google', model: 'local-model', agentName: '本地助手' }],
    });
    const savedDsh = registry.save({
        ...dsh,
        name: '自定义 DeepSeek Harness',
        versionArgs: ['-V'],
        models: [{ provider: 'DeepSeek', model: 'local-model' }],
    });

    assert.deepEqual(registry.scan().entries, [savedAgy, savedDsh]);
    assert.deepEqual(new CliRegistry(root).overview().entries, [savedAgy, savedDsh]);
}

function verifyRejectedHarness(root: string): void {

    const registry = new CliRegistry(root);
    installDesktopHarness(root);
    const launcher = join(root, ...desktopDsh);

    writeFileSync(launcher, '@echo off\r\necho unknown launcher\r\n');
    assert.deepEqual(registry.scan().entries, []);

    const tampered = harnessScript.replace('lib\\cli.js', 'lib\\other.js');
    writeFileSync(launcher, tampered);
    assert.deepEqual(registry.scan().entries, []);

    writeFileSync(launcher, harnessScript);
    unlinkSync(join(root, ...harnessArchive));
    assert.deepEqual(registry.scan().entries, []);
}

function verifyHarnessCommand(root: string): void {

    installDesktopHarness(root);
    const launcher = join(root, ...desktopDsh);
    const args = ['headless', '--json', 'two words & more'];
    const archive = join(root, ...harnessArchive);
    const main = join(archive, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
    const previous = process.env.ELECTRON_RUN_AS_NODE;
    process.env.DEEPSEEK_API_KEY = 'fixture';
    const command = desktopHarnessCommand(launcher, harnessScript, args);

    assert.equal(command.file, join(root, ...harness, 'DeepSeek Harness.exe'));
    assert.deepEqual(command.args, ['--expose-internals', main, ...args]);
    assert.equal(command.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(command.env.DEEPSEEK_API_KEY, 'fixture');
    assert.equal(process.env.ELECTRON_RUN_AS_NODE, previous);
    assert.match(failureMessage('DEEPSEEK_API_KEY is required. fixture', ''), /缺少 DeepSeek 凭据/);
    assert.doesNotMatch(failureMessage('missing DEEPSEEK_API_KEY fixture', ''), /fixture/);
}

function verifyRejectedForwarders(root: string): void {

    installLaunchers(root);
    const agy = join(root, 'npm', 'agy.cmd');
    const dsh = join(root, 'npm', 'dsh.cmd');
    const call = String.raw`call "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" %*`;
    writeFileSync(agy, '@echo off\n"%USERPROFILE%\\.gemini\\bin\\other.exe" %*\nexit /b %ERRORLEVEL%');
    writeFileSync(dsh, '@echo off\nsetlocal\nif not defined DEEPSEEK_API_KEY set "CRED=other"\n' + call + '\nexit /b %ERRORLEVEL%');

    assert.equal(discoverableEntry(agy), '');
    assert.equal(discoverableEntry(dsh), '');
    assert.equal(discoverableEntry(join(root, ...desktopDsh)), join(root, ...desktopDsh));
}

test('桌面版 Harness 以独立参数传入固定脚本，环境变更仅对子进程生效', isolated.bind(null, verifyHarnessCommand));
test('拒绝目标或初始化语句被修改的旧版转发脚本', isolated.bind(null, verifyRejectedForwarders));
test('桌面版 CLI 的入口优先于 npm 目录中的转发脚本', isolated.bind(null, verifyDesktopPreference));
test('重新扫描保留已保存的转发脚本配置且不重复添加', isolated.bind(null, verifySavedLaunchers));
test('未知、被篡改或缺少配套文件的 DeepSeek Harness 启动脚本不会被发现', isolated.bind(null, verifyRejectedHarness));
