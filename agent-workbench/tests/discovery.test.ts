import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
    existsSync, linkSync, mkdirSync, mkdtempDisposableSync, readFileSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { publishBridge } from '../server/discovery.js';

const installRoot = resolve(import.meta.dirname, '../..');
const hash = createHash('sha256').update(installRoot.toUpperCase()).digest('hex').slice(0, 24);

async function launch(local: string, name: string) {

    const saved = join(local, name);
    mkdirSync(join(saved, 'Core'), { recursive: true });
    writeFileSync(join(saved, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));
    const child = spawn(process.execPath, [join(installRoot, 'dist/server/main.js'), '--tray'], {
        env: {
            ...process.env, LOCALAPPDATA: local, USERPROFILE: local, APPDATA: local, PATH: local,
            ProgramFiles: local, AGENT_WORKBENCH_SAVED: saved, PORT: '0'
        },
        windowsHide: true, timeout: 25000
    });
    const closed = once(child, 'close');

    try {
        const lines = createInterface({ input: child.stdout });
        const first = await lines[Symbol.asyncIterator]().next();
        assert.ok(!first.done);
        assert.match(first.value, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    } catch (error) {
        child.stdin.end();
        await closed;
        throw error;
    }

    return { child, closed };
}

function verifyAcl(file: string): void {

    if (process.platform === 'win32') {
        const shell = join(process.env.SystemRoot ?? '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const script = [
            "$ErrorActionPreference = 'Stop'",
            '$user = [Security.Principal.WindowsIdentity]::GetCurrent().User',
            '$acl = [IO.File]::GetAccessControl($env:AW_TEST_FILE)',
            '$rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])',
            'if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $user) { exit 1 }'
        ].join('\n');
        execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
            windowsHide: true, env: { ...process.env, AW_TEST_FILE: file }
        });
    }
}

async function rotation(): Promise<void> {

    using local = mkdtempDisposableSync(join(tmpdir(), 'aw-bridge-'));
    const file = join(local.path, 'AgentWorkbench', hash, 'bridge.json');
    const first = await launch(local.path, 'first');

    try {
        const old = JSON.parse(readFileSync(file, 'utf8'));
        const second = await launch(local.path, 'second');

        try {
            const record = JSON.parse(readFileSync(file, 'utf8'));
            assert.ok(record.token !== old.token);
            const health = 'http://127.0.0.1:' + record.port + '/bridge/v1/api/health';
            const headers = { Authorization: 'Bearer ' + old.token };
            assert.equal((await fetch(health, { headers })).status, 401);
            first.child.stdin.end();
            assert.equal((await first.closed)[0], 0);
            assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), record);
            verifyAcl(file);
        } finally {
            second.child.stdin.end();
            assert.equal((await second.closed)[0], 0);
        }

        assert.equal(existsSync(file), false);
    } finally {
        if (first.child.exitCode === null) {
            first.child.stdin.end();
        }

        await first.closed;
    }
}

function rejectLinks(): void {

    using local = mkdtempDisposableSync(join(tmpdir(), 'aw-links-'));
    const previous = process.env.LOCALAPPDATA;
    const target = join(local.path, 'target');
    mkdirSync(target);

    try {
        process.env.LOCALAPPDATA = local.path;
        symlinkSync(target, join(local.path, 'AgentWorkbench'), 'junction');
        assert.throws(publishBridge.bind(null, installRoot, 1, 'unused'));
        assert.equal(existsSync(join(target, hash)), false);

        process.env.LOCALAPPDATA = target;
        const directory = join(target, 'AgentWorkbench', hash);
        mkdirSync(directory, { recursive: true });
        const original = join(target, 'original');
        writeFileSync(original, 'preserve');
        linkSync(original, join(directory, 'bridge.json'));
        assert.throws(publishBridge.bind(null, installRoot, 1, 'unused'));
        assert.equal(readFileSync(original, 'utf8'), 'preserve');
    } finally {
        if (previous === undefined) {
            delete process.env.LOCALAPPDATA;
        } else {
            process.env.LOCALAPPDATA = previous;
        }
    }
}

test('新实例更换凭据，旧实例退出不删除新记录，凭据只有当前用户可读', rotation);
test('拒绝目录链接及已存在的凭据硬链接', rejectLinks);
