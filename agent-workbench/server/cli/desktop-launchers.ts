import { lstatSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { executablePath } from './config.js';

const harnessBin = 'Programs\\DeepSeek Harness\\resources\\runtime\\cli\\bin';
const harnessMain = 'dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js';
const legacySetup = [
    'if not defined DEEPSEEK_API_KEY set "CRED=%USERPROFILE%\\.dsh\\.credentials.yaml"',
    'if not defined DEEPSEEK_API_KEY if exist "%CRED%" for /f "usebackq tokens=2 delims=: " %%A in '
        + '(`findstr /c:"DEEPSEEK_API_KEY" "%CRED%"`) do set "DEEPSEEK_API_KEY=%%A"'
].join('\n');
const desktopScript = [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'set "ELECTRON_RUN_AS_NODE=1"',
    '"%~dp0..\\..\\..\\..\\DeepSeek Harness.exe" --expose-internals "%~dp0..\\..\\..\\app.asar\\' + harnessMain + '" %*',
    'exit /b %errorlevel%'
].join('\n');

export function desktopLauncher(template: string): string {

    let path = '';

    if (template === 'antigravity') {
        path = win32.join(process.env.USERPROFILE ?? '', '.gemini', 'bin', 'agy.exe');
    } else if (template === 'dsh') {
        path = win32.join(process.env.LOCALAPPDATA ?? '', harnessBin, 'dsh.cmd');
    }

    return path;
}

export function readLauncher(file: string): string {

    const info = lstatSync(file);

    if (!info.isFile()) {
        throw new Error('CLI 路径不可用，启动脚本必须是普通文件');
    }

    if (info.size > 65536) {
        throw new Error('CLI 路径不可用，启动脚本超过 64 KB');
    }

    return readFileSync(file, 'utf8');
}

function statements(source: string): string {

    const lines: string[] = [];

    for (const row of source.split(/\r?\n/)) {
        const line = row.trim();

        if (    line
            &&  !/^rem\s/i.test(line)) {
            lines.push(line);
        }
    }

    return lines.join('\n');
}

// 只认旧版转发器的固定目标。忽略其凭据初始化，不执行批处理，也不读取凭据文件。
export function forwardedLauncher(file: string, source: string): string {

    const npm = win32.join(process.env.APPDATA ?? '', 'npm').toLowerCase();
    let target = file;

    if (win32.dirname(file).toLowerCase() === npm) {
        const name = win32.basename(file).toLowerCase();
        const lines = statements(source);

        if (name === 'agy.cmd') {
            if (lines === '@echo off\n"%USERPROFILE%\\.gemini\\bin\\agy.exe" %*\nexit /b %ERRORLEVEL%') {
                target = executablePath(desktopLauncher('antigravity'));

                if (!lstatSync(target).isFile()) {
                    throw new Error('CLI 路径不可用，未找到 Antigravity 的 agy.exe');
                }
            }
        } else if (name === 'dsh.cmd') {
            const call = 'call "%LOCALAPPDATA%\\' + harnessBin + '\\dsh.cmd" %*';
            const wrapper = lines.replace('setlocal\n' + legacySetup + '\n', 'setlocal\n');

            if (wrapper === '@echo off\nsetlocal\n' + call + '\nexit /b %ERRORLEVEL%') {
                target = executablePath(desktopLauncher('dsh'));
            }
        }
    }

    return target;
}

export function desktopHarnessCommand(file: string, source: string, args: string[]) {

    if (statements(source) !== desktopScript) {
        throw new Error('CLI 路径不可用，无法识别 DeepSeek Harness 桌面版启动脚本');
    }

    const root = win32.resolve(win32.dirname(file), '..', '..', '..', '..');
    const executable = executablePath(win32.join(root, 'DeepSeek Harness.exe'));
    const archive = win32.join(root, 'resources', 'app.asar');

    for (const path of [executable, archive]) {
        const info = lstatSync(path, { throwIfNoEntry: false });

        if (    !info
            ||  !info.isFile()) {
            throw new Error('CLI 路径不可用，DeepSeek Harness 桌面版缺少 ' + win32.basename(path));
        }
    }

    const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };

    return { file: executable, args: ['--expose-internals', win32.join(archive, harnessMain), ...args], env };
}
