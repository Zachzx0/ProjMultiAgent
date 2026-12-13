import { execFile } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import type { CliConfig } from '../../shared/cli.js';
import { isLocalPath } from './config.js';
import { desktopCodex } from './templates.js';

const run = promisify(execFile);
const verifyPublisher = [
    "$ErrorActionPreference = 'Stop'",
    "Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1')",
    '$signature = Microsoft.PowerShell.Security\\Get-AuthenticodeSignature -LiteralPath $env:CODEX_VERIFY_FILE',
    "if ($signature.Status -ne 'Valid') { exit 1 }",
    '$publisher = \'CN="OpenAI OpCo, LLC", O="OpenAI OpCo, LLC", L=San Francisco, S=California, C=US\'',
    "if ($signature.SignerCertificate.Subject -cne $publisher) { exit 1 }",
    "[Console]::Write('Valid')"
].join('\n');

function plainDirectory(directory: string): boolean {

    return lstatSync(directory).isDirectory();
}

function missingDesktopEntry(path: string, local: string): boolean {

    const vendor = win32.join(local, 'OpenAI');
    const product = win32.join(vendor, 'Codex');
    const bin = win32.join(product, 'bin');
    const prefix = bin + '\\';
    let bMissing = false;

    do {
        if (!isLocalPath(local)) {
            break;
        }

        if (!path.toLowerCase().startsWith(prefix.toLowerCase())) {
            break;
        }

        if (!/^[a-f\d]{8,64}\\codex\.exe$/i.test(path.slice(prefix.length))) {
            break;
        }

        if (![vendor, product, bin].every(plainDirectory)) {
            break;
        }

        const hash = lstatSync(win32.dirname(path), { throwIfNoEntry: false });

        if (hash !== undefined) {
            if (!hash.isDirectory()) {
                break;
            }
        }

        bMissing = lstatSync(path, { throwIfNoEntry: false }) === undefined;
    } while (false);

    return bMissing;
}

export function movedDesktopPath(original: CliConfig): string {

    let candidate = '';

    try {
        if (original.template === 'codex') {
            if (original.format === 'codex') {
                if (missingDesktopEntry(original.executable, process.env.LOCALAPPDATA ?? '')) {
                    candidate = desktopCodex();
                }
            }
        }
    } catch {
        // 无法访问旧入口时保留原配置。
    }

    return candidate;
}

export async function signedCodex(path: string, signal: AbortSignal): Promise<boolean> {

    const system = process.env.SystemRoot ?? 'C:\\Windows';
    const executable = win32.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    let bVerified = false;

    try {
        if (isLocalPath(executable)) {
            const args = ['-NoProfile', '-NonInteractive', '-Command', verifyPublisher];
            const env = { SystemRoot: system, PSModulePath: win32.join(win32.dirname(executable), 'Modules'), CODEX_VERIFY_FILE: path };
            const { stdout } = await run(executable, args, { env, windowsHide: true, timeout: 10000, signal });
            bVerified = stdout === 'Valid';
        }
    } catch {
        // 签名不可验证、超时或取消时禁止迁移。
    }

    return bVerified;
}
