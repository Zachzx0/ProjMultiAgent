import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { presetProfile, type ProjectCommand } from '../shared/project.js';
import { prepareCommand } from '../server/cli/project-command.js';
import { parseProfile, profileDigest, readProfile, runProfileCommand, saveProfile } from '../server/profiles.js';

function fixture(context: TestContext) {

    const base = mkdtempSync(join(tmpdir(), 'workbench project '));
    context.after(rmSync.bind(null, base, { recursive: true, force: true }));
    const root = join(base, 'my game');
    const other = join(base, 'other');
    const saved = join(base, 'Saved');
    mkdirSync(root);
    mkdirSync(other);

    return { root, other, saved };
}

function collect(chunks: Buffer[], chunk: Buffer): void {

    chunks.push(chunk);
}

async function execute(command: ProjectCommand, root: string, saved: string): Promise<string> {

    const chunks: Buffer[] = [];

    await runProfileCommand(command, root, saved, new AbortController().signal, collect.bind(null, chunks));

    return Buffer.concat(chunks).toString('utf8').trim();
}

async function nativeProject(context: TestContext): Promise<void> {

    const { root, saved, other } = fixture(context);
    const test = { file: process.execPath, cwd: 'sub dir', args: ['run.cjs', 'a & b'], minutes: 1 };
    const profile = { name: 'Game', test };
    const script = join(root, test.cwd, 'run.cjs');
    mkdirSync(join(root, test.cwd));
    writeFileSync(script, 'console.log(process.argv[2]);');

    const initial = saveProfile(root, saved, profile, '');
    assert.deepEqual(readProfile(root, saved), initial);
    assert.equal(readProfile(other, saved).profile, undefined);
    assert.equal(await execute(test, root, saved), 'a & b');

    const updated = saveProfile(root, saved, profile, initial.revision);
    assert.notEqual(updated.revision, initial.revision);
    assert.throws(saveProfile.bind(null, root, saved, profile, initial.revision), /重新加载/);

    writeFileSync(script, 'console.log(process.argv[1]);');
    assert.equal(readProfile(root, saved).bChanged, true);
    assert.equal(saveProfile(root, saved, profile, updated.revision).bChanged, false);

    unlinkSync(script);
    assert.equal(readProfile(root, saved).bChanged, true);
    assert.throws(profileDigest.bind(null, root, saved, profile));
}

function npmProject(context: TestContext): void {

    const { root, saved } = fixture(context);
    const manifest = join(root, 'package.json');
    writeFileSync(manifest, '{}');

    assert.equal(readProfile(root, saved).preset, 'npm');
    saveProfile(root, saved, presetProfile('npm'), '');
    assert.equal(readProfile(root, saved).bChanged, false);

    writeFileSync(manifest, '{"scripts":{"test":"node test.cjs"}}');
    assert.equal(readProfile(root, saved).bChanged, true);
}

function checkDraft(): void {

    const build = { file: './build.cmd', args: ['my target'], minutes: 1440 };
    const input = { name: 'Draft', build };

    assert.deepEqual(parseProfile(input).build, { ...build, cwd: '.' });

    for (const fields of [
        { minutes: 0 }, { minutes: 1441 }, { minutes: 1.5 }, { cwd: '../other' }, { file: 'cmd.exe' },
        { args: ['a&b'] }, { args: ['a"b'] }, { args: ['%TEMP%'] }, { args: ['a|b'] },
        { file: 'pwsh', args: ['-Command', 'echo test'] }, { args: Array(129).fill('a') }
    ]) {
        assert.throws(parseProfile.bind(null, { ...input, build: { ...build, ...fields } }));
    }
}

function resolvedNode(context: TestContext): void {

    const { root, saved, other } = fixture(context);
    const alias = join(other, 'current');
    const version = join(other, 'v1');
    mkdirSync(version);
    symlinkSync(version, alias, 'junction');
    const binary = join(version, 'node.exe');
    const active = join(alias, 'node.exe');
    writeFileSync(binary, 'test runtime');
    writeFileSync(join(root, 'run.cjs'), '');
    const command = { file: 'node', args: ['run.cjs'], cwd: '.', minutes: 1 };
    const original = process.execPath;

    try {
        process.execPath = active;
        const resolved = prepareCommand(command, root, saved);
        assert.equal(resolved.file, realpathSync.native(binary));
        assert.equal(prepareCommand({ ...command, file: active }, root, saved).file, resolved.file);
        writeFileSync(binary, 'changed runtime');
        assert.notEqual(prepareCommand(command, root, saved).digest, resolved.digest);

        const redirect = join(root, 'redirect');
        symlinkSync(version, redirect, 'junction');
        const linked = { ...command, file: join(redirect, 'node.exe') };
        assert.throws(prepareCommand.bind(null, linked, root, saved), /链接/);

        const unsafe = join(root, 'node.exe');
        writeFileSync(unsafe, 'project program');
        process.execPath = unsafe;
        assert.throws(prepareCommand.bind(null, command, root, saved), /待检查项目/);
    } finally {
        process.execPath = original;
    }
}

test('只解析当前 Node 运行程序的目录联接，核对真实程序版本，拒绝隐式使用项目中的程序', resolvedNode);

function verifyHostNode(context: TestContext): void {

    const { root, saved, other } = fixture(context);
    const active = join(other, 'active');
    const alternate = join(other, 'alternate');
    const alias = join(other, 'current');
    const file = join(alias, 'node.exe');
    mkdirSync(active);
    mkdirSync(alternate);
    symlinkSync(active, alias, 'junction');
    const binary = join(active, 'node.exe');
    writeFileSync(binary, 'host node');
    writeFileSync(join(alternate, 'node.exe'), 'other node');
    writeFileSync(join(root, 'run.cjs'), '');
    const command = { file, cwd: '.', args: ['run.cjs'], minutes: 1 };
    const previous = process.env;
    const versions = Object.getOwnPropertyDescriptor(process.versions, 'electron');

    try {
        Object.defineProperty(process.versions, 'electron', { configurable: true, value: 'fixture' });
        process.env = { ...previous, PATH: alias, NVM_SYMLINK: alias };
        const selected = prepareCommand(command, root, saved);
        assert.equal(selected.file, realpathSync.native(binary));
        assert.equal(prepareCommand({ ...command, file: 'node' }, root, saved).digest, selected.digest);

        // 宿主当前运行时已变化，不能用原来的目录联接偷偷选择另一份程序。
        process.env.PATH = alternate;
        assert.throws(prepareCommand.bind(null, command, root, saved), /链接/);
        assert.notEqual(prepareCommand({ ...command, file: 'node' }, root, saved).digest, selected.digest);
    } finally {
        process.env = previous;

        if (versions) {
            Object.defineProperty(process.versions, 'electron', versions);
        } else {
            Reflect.deleteProperty(process.versions, 'electron');
        }
    }
}

test('DSH 仅解析宿主当前选中的外部 Node 入口，其他目录联接不放行', { skip: process.platform !== 'win32' }, verifyHostNode);

function rejectLinks(context: TestContext): void {

    const { root, saved, other } = fixture(context);
    symlinkSync(other, join(root, 'redirect'), 'junction');
    writeFileSync(join(other, 'run.js'), '');

    const test = { file: 'node', args: ['redirect/run.js'], minutes: 1, cwd: '.' };

    assert.throws(saveProfile.bind(null, root, saved, { name: 'Link', test }, ''), /链接/);
}

async function windowsBatch(context: TestContext): Promise<void> {

    const { root, saved } = fixture(context);
    const build = { file: './my build.bat', args: ['my target', 'Win64'], minutes: 1, cwd: '.' };
    const script = join(root, build.file);
    writeFileSync(script, '@echo %~1 %~2\r\n');

    saveProfile(root, saved, { name: 'Batch', build }, '');
    assert.equal(await execute(build, root, saved), 'my target Win64');

    writeFileSync(script, '@echo changed\r\n');
    assert.equal(readProfile(root, saved).bChanged, true);
}

function windowsPowerShell(context: TestContext): void {

    const { root, saved } = fixture(context);
    const script = join(root, 'check game.ps1');
    const file = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const test = { file, args: ['-NoProfile', '-File', 'check game.ps1'], minutes: 1, cwd: '.' };
    writeFileSync(script, 'exit 0');

    saveProfile(root, saved, { name: 'PowerShell', test }, '');
    assert.equal(readProfile(root, saved).bChanged, false);

    writeFileSync(script, 'exit 1');
    assert.equal(readProfile(root, saved).bChanged, true);
}

test('profile revisions, isolation, literal arguments and entry script drift', nativeProject);
test('npm preset tracks package.json', npmProject);
test('drafts allow unresolved paths but enforce structured arguments', checkDraft);
test('project scripts cannot escape through junctions', rejectLinks);
test('batch paths and arguments with spaces', { skip: process.platform !== 'win32' }, windowsBatch);
test('PowerShell -File script drift', { skip: process.platform !== 'win32' }, windowsPowerShell);
