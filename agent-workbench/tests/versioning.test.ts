import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Execution } from '../shared/contracts.js';
import { Problem } from '../server/problem.js';
import { applyChanges, matchesWrites, prepareChanges, recordWrites } from '../server/project.js';
import { captureBaseline, commitChanges, prepareBaseline, previewDiff, revertChanges } from '../server/versioning.js';

const prefix = join(tmpdir(), 'workbench-git-');
const edit = { path: 'edit', before: 'old', after: 'new' };

function git(root: string, ...args: string[]): string {

    const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null', TEMP: process.env.TEMP, TMP: process.env.TMP
    };

    return execFileSync('git', args, { cwd: root, env, windowsHide: true, encoding: 'utf8' }).trim();
}

function initialize(root: string): void {

    git(root, 'init', '-q');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'user.email', 'test@example.invalid');
    git(root, 'config', 'core.autocrlf', 'false');

    for (const file of ['edit', 'remove', 'move', 'other']) {
        writeFileSync(join(root, file), 'old');
    }

    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'base');
}

function roundTrip(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const directory = temporary.path;
    const saved = join(directory, 'Saved');
    initialize(directory);
    const other = join(directory, 'other');
    writeFileSync(other, 'staged');
    git(directory, 'add', 'other');
    writeFileSync(other, 'unstaged');

    const changes = prepareChanges(directory, [
        edit, { operation: 'delete', path: 'remove', before: 'old', after: '' },
        { operation: 'rename', path: 'move', destination: 'sub/新名', before: 'old', after: 'old' },
        { path: '--help', before: '', after: 'created' }
    ], saved);

    const gitBase = captureBaseline(directory, changes, saved);
    const state = { directory, changes, gitBase } as Execution;
    assert.equal(gitBase, git(directory, 'rev-parse', 'HEAD'));
    applyChanges(directory, changes, saved);

    const index = join(directory, '.git', 'index');
    const original = readFileSync(index);
    const diff = previewDiff(state, saved);
    assert.match(diff, /\+created/);
    assert.match(diff, /deleted file mode/);
    assert.match(diff, /新名/);
    assert.match(diff, /\+new/);
    assert.deepEqual(readFileSync(index), original);

    writeFileSync(join(directory, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    state.commitId = commitChanges(state, saved, '-m task');
    assert.equal(state.commitId, git(directory, 'rev-parse', 'HEAD'));
    assert.match(previewDiff(state, saved), /\+created/);
    assert.equal(git(directory, 'show', 'HEAD:other'), 'old');
    assert.equal(git(directory, 'show', ':other'), 'staged');
    assert.equal(readFileSync(other, 'utf8'), 'unstaged');
    assert.throws(revertChanges.bind(null, state, saved), /工作区/);

    git(directory, 'restore', '--source=HEAD', '--staged', '--worktree', '--', 'other');
    state.revertId = revertChanges(state, saved);
    assert.equal(git(directory, 'rev-parse', 'HEAD^'), state.commitId);
    assert.equal(git(directory, 'rev-parse', 'HEAD^{tree}'), git(directory, 'rev-parse', gitBase + '^{tree}'));
    assert.equal(git(directory, 'status', '--porcelain'), '');
    assert.equal(existsSync(join(directory, '--help')), false);
}

function rejectDrift(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const directory = temporary.path;
    const saved = join(directory, 'Saved');
    writeFileSync(join(directory, 'edit'), 'old');
    const changes = prepareChanges(directory, [edit], saved);
    assert.equal(captureBaseline(directory, changes, saved), '');
    initialize(directory);
    const gitBase = captureBaseline(directory, changes, saved);
    const state = { directory, changes, gitBase } as Execution;
    applyChanges(directory, changes, saved);
    const dirty = prepareChanges(directory, [{ ...edit, before: 'new', after: 'later' }], saved);
    assert.equal(captureBaseline(directory, dirty, saved), '');
    writeFileSync(join(directory, 'edit'), 'manual');
    assert.throws(commitChanges.bind(null, state, saved, 'manual'), Problem);
    writeFileSync(join(directory, 'edit'), 'new');
    git(directory, 'commit', '--allow-empty', '-qm', 'other');
    assert.throws(commitChanges.bind(null, state, saved, 'drift'), /HEAD/);
}

function repairFiles(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const directory = temporary.path;
    const saved = join(directory, 'Saved');
    initialize(directory);
    const changes = prepareChanges(directory, [
        edit, { operation: 'rename', path: 'move', destination: 'renamed' }
    ], saved);
    const state = { directory, changes } as Execution;
    prepareBaseline(state, saved);
    const original = state.gitBase;
    applyChanges(directory, changes, saved);
    recordWrites(state);

    state.changes = prepareChanges(directory, [
        { path: 'renamed', before: 'old', after: 'fixed' },
        { path: 'additional', before: '', after: 'new file' }
    ], saved);
    prepareBaseline(state, saved);
    assert.ok(original);
    assert.equal(state.gitBase, original);
    applyChanges(directory, state.changes, saved);
    recordWrites(state);
    assert.equal(matchesWrites(state, saved), true);
    const diff = previewDiff(state, saved);
    assert.match(diff, /\+new file/);
    assert.match(diff, /\+fixed/);
    assert.match(diff, /a\/edit/);
    writeFileSync(join(directory, 'edit'), 'user update');
    assert.equal(matchesWrites(state, saved), false);
    assert.throws(commitChanges.bind(null, state, saved, 'conflict'), /变化/);
    writeFileSync(join(directory, 'edit'), 'new');
    state.commitId = commitChanges(state, saved, 'combined');
    assert.equal(git(directory, 'show', 'HEAD:renamed'), 'fixed');
    assert.equal(git(directory, 'show', 'HEAD:edit'), 'new');
    assert.equal(git(directory, 'status', '--porcelain'), '');
}

test('修复保留初始基线，跨轮检查、预览并提交全部任务路径', repairFiles);
test('preview, commit and revert only task paths while preserving unrelated staged edits', roundTrip);
test('missing repository, local edits and a moved HEAD prevent unsafe commits', rejectDrift);
