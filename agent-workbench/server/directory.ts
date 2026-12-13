import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Problem } from './problem.js';

const run = promisify(execFile);

// 固定的系统对话框，不把任何请求数据拼入脚本或命令行。
const selectFolder = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    '[Windows.Forms.Application]::EnableVisualStyles()',
    '$picker = New-Object Windows.Forms.FolderBrowserDialog',
    '$picker.ShowNewFolderButton = $false',
    'try {',
    '    if ($picker.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {',
    '        [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($picker.SelectedPath)))',
    '    }',
    '} finally {',
    '    $picker.Dispose()',
    '}'
].join('\n');

export async function selectDirectory(signal: AbortSignal): Promise<string> {

    const system = process.env.SystemRoot ?? 'C:\\Windows';
    const executable = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    let directory: string;

    try {
        const args = ['-NoProfile', '-NonInteractive', '-STA', '-Command', selectFolder];
        const { stdout } = await run(executable, args, { windowsHide: true, timeout: 180000, signal });
        directory = Buffer.from(stdout.trim(), 'base64').toString('utf8');
    } catch {
        throw new Problem(422, '无法打开系统目录选择器，请直接输入项目的绝对路径。');
    }

    return directory;
}
