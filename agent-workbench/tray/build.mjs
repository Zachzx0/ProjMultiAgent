import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
    throw new Error('托盘程序需要在 Windows 上使用 .NET Framework 编译。');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

execFileSync(compiler, [
    '/nologo', '/target:winexe', '/codepage:65001', '/langversion:5',
    '/optimize+', '/warnaserror+', '/out:AgentWorkbench.exe',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
    join('tray', 'Program.cs'), join('tray', 'Service.cs'), join('tray', 'Tray.cs')
], { cwd: root, stdio: 'inherit', windowsHide: true });
