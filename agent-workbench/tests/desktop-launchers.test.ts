import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { failureMessage } from '../server/cli/decode.js';
import { desktopHarnessCommand } from '../server/cli/desktop-launchers.js';
import { discoverableEntry } from '../server/cli/process.js';
import { CliRegistry } from '../server/cli/registry.js';

const prefix = join(tmpdir(), 'workbench-desktop-launchers-');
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
