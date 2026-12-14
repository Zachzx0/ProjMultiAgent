import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
    chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

// 只向系统 PowerShell 提供目录路径，凭据不会进入命令行或子进程环境。
const protectDirectory = String.raw`
$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
foreach ($path in @($env:AW_PARENT, $env:AW_DIRECTORY)) {
    $dir = [IO.DirectoryInfo]::new($path)
    $dir.Refresh()
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Invalid directory' }
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($user)
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
    $dir.SetAccessControl($acl)
    $actual = $dir.GetAccessControl()
    $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $user) {
        throw 'Invalid permissions'
    }
}
`;

function checkDirectory(directory: string): void {

    if (!lstatSync(directory).isDirectory()) {
        throw new Error('插件连接目录无效。');
    }
}

function createDirectory(directory: string): void {

    if (!lstatSync(directory, { throwIfNoEntry: false })) {
        mkdirSync(directory, { mode: 0o700 });
    }

    checkDirectory(directory);
}

function prepareDirectory(installRoot: string): string {

    const local = process.env.LOCALAPPDATA ?? '';

    if (!isAbsolute(local)) {
        throw new Error('缺少本机用户目录。');
    }

    checkDirectory(local);
    const hash = createHash('sha256').update(resolve(installRoot).toUpperCase()).digest('hex').slice(0, 24);
    const parent = join(local, 'AgentWorkbench');
    const directory = join(parent, hash);
    createDirectory(parent);
    createDirectory(directory);
    // 在设置可继承权限前拒绝链接，避免改变链接目标的权限。
    checkRecord(join(directory, 'bridge.json'));

    if (process.platform === 'win32') {
        const system = process.env.SystemRoot ?? '';

        if (!isAbsolute(system)) {
            throw new Error('缺少系统路径。');
        }

        const shell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', protectDirectory], {
            env: { ...process.env, AW_PARENT: parent, AW_DIRECTORY: directory },
            windowsHide: true, timeout: 8000, stdio: 'ignore'
        });
    } else {
        chmodSync(parent, 0o700);
        chmodSync(directory, 0o700);
    }

    return directory;
}

function checkRecord(file: string): boolean {

    const stat = lstatSync(file, { throwIfNoEntry: false });

    if (stat) {
        if (!stat.isFile()) {
            throw new Error('插件连接文件无效。');
        }

        if (stat.nlink !== 1) {
            throw new Error('插件连接文件不允许链接。');
        }
    }

    return stat !== undefined;
}

// 发布和退出使用同一把锁，防止旧实例在比较内容后误删新实例。
function updateRecord(directory: string, record: string, bPublish: boolean): void {

    checkDirectory(resolve(directory, '../..'));
    checkDirectory(resolve(directory, '..'));
    checkDirectory(directory);
    const file = join(directory, 'bridge.json');
    const lock = join(directory, 'bridge.lock');
    mkdirSync(lock, { mode: 0o700 });

    try {
        const bExists = checkRecord(file);

        if (bPublish) {
            const temporary = join(directory, randomUUID() + '.tmp');

            try {
                writeFileSync(temporary, record, { flag: 'wx', mode: 0o600 });
                renameSync(temporary, file);
            } finally {
                rmSync(temporary, { force: true });
            }
        } else if (bExists) {
            if (readFileSync(file, 'utf8') === record) {
                rmSync(file);
            }
        }
    } finally {
        rmdirSync(lock);
    }
}

function cleanup(directory: string, record: string): void {

    try {
        updateRecord(directory, record, false);
    } catch {
        console.warn('未能清理本次插件连接信息。');
    }
}

export function publishBridge(installRoot: string, port: number, token: string): () => void {

    const directory = prepareDirectory(installRoot);
    const record = JSON.stringify({ version: 1, port, token });
    updateRecord(directory, record, true);

    return cleanup.bind(null, directory, record);
}
