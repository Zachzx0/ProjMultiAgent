import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function verifyWindowsLaunch() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'workbench CLI 测试 '));
    const launcher = join(root.path, 'Workbench CLI.exe');
    copyFileSync(new URL('../dist/WorkbenchCli.exe', import.meta.url), launcher);

    // 入口本身也必须是 Windows GUI 子系统，防止命令启动之前先闪出控制台。
    const bytes = readFileSync(launcher);
    const pe = bytes.readUInt32LE(0x3c);
    assert.equal(bytes.readUInt16LE(pe + 24 + 68), 2);

    const args = ['', 'two words', '中文', 'quote"me', 'a b\\', '&', '|', '%TEMP%', '!VAR!'];
    const input = Buffer.from([0, 1, 13, 10, 26, 255, 128]);
    const script = fileURLToPath(import.meta.url);
    const child = spawnSync(launcher, [process.execPath, script, 'check-pipes', ...args], {
        cwd: root.path, windowsHide: true, shell: false, input, timeout: 10000,
        env: { SystemRoot: process.env.SystemRoot, WORKBENCH_TEST_VALUE: 'test' }
    });

    assert.ifError(child.error);
    assert.equal(child.status, 37, child.stderr.toString());
    assert.deepEqual(child.stdout, input);
    const properties = JSON.parse(child.stderr.toString());
    assert.deepEqual(properties.args, args);
    assert.equal(properties.directory, root.path);
    assert.equal(properties.value, 'test');
}

if (process.argv[2] === 'check-pipes') {
    const properties = {
        args: process.argv.slice(3), directory: process.cwd(), value: process.env.WORKBENCH_TEST_VALUE
    };
    writeFileSync(1, readFileSync(0));
    writeFileSync(2, JSON.stringify(properties));
    process.exitCode = 37;
} else {
    test('Windows silent launch preserves argv, raw streams, working directory and exit status',
        { skip: process.platform !== 'win32' }, verifyWindowsLaunch);
}
