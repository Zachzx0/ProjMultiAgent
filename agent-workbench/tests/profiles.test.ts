import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { presetProfile, type ProjectCommand } from '../shared/project.js';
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
