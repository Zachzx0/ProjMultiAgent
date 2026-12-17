import assert from 'node:assert/strict';
import {
    chmodSync, existsSync, linkSync, mkdirSync, mkdtempDisposableSync, readFileSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test } from 'node:test';
import { Problem } from '../server/problem.js';
import { alreadyApplied, applyChanges, checkBaseline, prepareChanges, projectDirectory } from '../server/project.js';

const prefix = join(tmpdir(), 'workbench-project-');
const create = { path: 'new/code.ts', before: '', after: 'export {};' };
const remove = { operation: 'delete', path: 'obsolete' };
const move = { operation: 'rename', path: 'source', destination: 'lib/moved.ts' };

function rejectPaths(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const nested = join(saved, 'data');
    mkdirSync(nested, { recursive: true });
    symlinkSync(saved, join(root, 'junction'), 'junction');

    for (const path of ['.', parse(root).root, saved, nested, join(root, 'junction'), '\\\\host\\work']) {
        assert.throws(projectDirectory.bind(null, path, saved), Problem);
    }

    const paths = [
        '../outside', 'dir\\..\\out', '/absolute', 'C:\\x', 'a:b', 'a./b', 'dir /x',
        'COM1.txt', '.git/config', 'd/.ENV.local', 'Saved/db', 'junction/file', 'GIT~1/x'
    ];

    for (const path of paths) {
        assert.throws(prepareChanges.bind(null, root, [{ ...create, path }], saved), Problem);
    }

    writeFileSync(join(root, move.path), 'original');

    for (const destination of paths) {
        assert.throws(prepareChanges.bind(null, root, [{ ...move, destination }], saved), Problem);
    }
}

function editFiles(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = join(root, 'a');
    writeFileSync(path, '\uFEFF甲\r\n乙\r\n丙\r\n');
    const changes = prepareChanges(root, [
        { path: 'a', before: '丙', after: '丁' },
        { path: 'a', before: '甲\n乙', after: '一\n二' },
        create
    ], saved);

    assert.equal(existsSync(join(root, 'new')), false);
    assert.match(changes[0].digest, /^[a-f0-9]{64}$/);
    assert.equal(changes[2].digest, '');
    assert.equal(changes[0].outputDigest, changes[1].outputDigest);
    assert.equal(alreadyApplied(root, changes, saved), false);
    applyChanges(root, changes, saved);
    assert.equal(alreadyApplied(root, changes, saved), true);
    assert.throws(applyChanges.bind(null, root, changes, saved), Problem);
    assert.equal(readFileSync(path, 'utf8'), '\uFEFF一\r\n二\r\n丁\r\n');
    assert.equal(readFileSync(join(root, create.path), 'utf8'), create.after);
}

function rejectUnsafeEdits(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = join(root, 'a');
    writeFileSync(path, 'aaab');
    const edit = { path: 'a', before: 'aaa', after: 'new' };

    for (const before of ['', 'aa', 'missing']) {
        assert.throws(prepareChanges.bind(null, root, [{ ...edit, before }], saved), Problem);
    }

    assert.throws(prepareChanges.bind(null, root, [edit, { ...edit, before: 'ab' }], saved), Problem);
    assert.throws(prepareChanges.bind(null, root, [create, create], saved), Problem);
    assert.throws(prepareChanges.bind(null, root, [{ ...edit, after: 'aaa' }], saved), Problem);
    writeFileSync(path, Buffer.from([97, 97, 97, 255]));
    assert.throws(prepareChanges.bind(null, root, [edit], saved), Problem);
    writeFileSync(path, 'aaab');
    linkSync(path, join(root, 'alias'));
    assert.throws(prepareChanges.bind(null, root, [edit], saved), Problem);
}

function preserveConcurrentChanges(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = join(root, 'a');
    writeFileSync(path, 'old');
    const changes = prepareChanges(root, [create, { path: 'a', before: 'old', after: 'new' }], saved);
    writeFileSync(path, 'old + manual');

    assert.throws(applyChanges.bind(null, root, changes, saved), Problem);
    assert.equal(readFileSync(path, 'utf8'), 'old + manual');
    assert.equal(existsSync(join(root, 'new')), false);
}

test('project rejects unsafe directories, aliases and protected paths', rejectPaths);
test('project prepares without writing and preserves CRLF and BOM', editFiles);
test('project rejects invalid, ambiguous, overlapping and linked edits', rejectUnsafeEdits);
test('project checks every digest before writing', preserveConcurrentChanges);

function revisePendingFiles(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = '材料/草案.md';
    const draft = { path, before: '', after: '\uFEFF标题\r\n甲\r\n乙\r\n结尾\r\n' };
    const untouched = { ...draft, path: '未选用.md' };
    const previous = prepareChanges(root, [draft, untouched], saved);
    const original = structuredClone(previous);
    const edits = [
        { path, before: '结尾', after: '附录' },
        create,
        { path: '材料\\草案.md', before: '甲\n乙', after: '一\n二\n三' }
    ];
    const expected = { ...draft, after: '\uFEFF标题\r\n一\r\n二\r\n三\r\n附录\r\n' };
    const changes = prepareChanges(root, edits, saved, previous);

    assert.deepEqual(changes, prepareChanges(root, [expected, create], saved));
    assert.deepEqual(previous, original);
    assert.equal(edits[2].before, '甲\n乙');
    assert.equal(existsSync(join(root, '材料')), false);
    assert.equal(alreadyApplied(root, changes, saved), false);
    checkBaseline(root, changes, saved);
    applyChanges(root, changes, saved);
    assert.equal(alreadyApplied(root, changes, saved), true);
    assert.equal(readFileSync(join(root, path), 'utf8'), expected.after);
    assert.equal(existsSync(join(root, untouched.path)), false);
}

function rejectUnverifiedDrafts(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = 'draft.md';
    const [draft] = prepareChanges(root, [{ path, before: '', after: '内容' }], saved);
    const edit = { path, before: '内容', after: '修订' };
    const propose = prepareChanges.bind(null, root, [edit], saved);

    assert.throws(propose, /磁盘上没有“draft\.md”/);
    assert.throws(propose.bind(null, [{ ...draft, path: 'other.md' }]), /磁盘上没有/);
    assert.throws(propose.bind(null, [{ ...draft, path: 'DRAFT.md' }]), /大小写/);
    assert.throws(propose.bind(null, [draft, draft]), /多个候选/);
    assert.throws(propose.bind(null, [{ ...draft, outputDigest: undefined }]), /校验失败/);
    assert.throws(propose.bind(null, [{ ...draft, after: '其他内容' }]), /校验失败/);
    assert.throws(propose.bind(null, [{ ...draft, digest: 'a'.repeat(64) }]), /已有文件/);
    assert.throws(propose.bind(null, [{ ...draft, before: '内容' }]), /已有文件/);
    assert.throws(propose.bind(null, [{ ...draft, operation: 'delete' }]), /删除或重命名/);

    const invalid = { ...draft, ...edit };
    assert.throws(checkBaseline.bind(null, root, [invalid], saved), /磁盘上没有/);
    assert.throws(applyChanges.bind(null, root, [invalid], saved), /磁盘上没有/);
    assert.equal(existsSync(join(root, path)), false);
}

function rejectConflictingDraftEdits(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = 'draft.md';
    const draft = { path, before: '', after: '甲乙丙甲' };
    const previous = prepareChanges(root, [draft], saved);
    const edit = { path, before: '乙丙', after: '丁' };
    const overlap = { ...edit, before: '甲乙' };
    const propose = prepareChanges.bind(null, root);

    const ambiguous = { ...edit, before: '甲' };
    const missing = { ...edit, before: '不存在' };
    assert.throws(propose.bind(null, [ambiguous], saved, previous), /上轮候选“draft\.md”中.*出现多次/);
    assert.throws(propose.bind(null, [missing], saved, previous), /上轮候选“draft\.md”中找不到/);

    assert.throws(propose.bind(null, [edit, overlap], saved, previous), /修改范围重叠/);
    assert.throws(propose.bind(null, [edit, draft], saved, previous), /不能同时提交/);
    assert.throws(propose.bind(null, [draft, edit], saved, previous), /不能同时提交/);
    assert.throws(propose.bind(null, [{ ...remove, path }], saved, previous), /需要已有文件/);
    assert.throws(propose.bind(null, [{ ...move, path }], saved, previous), /需要已有文件/);
    assert.throws(propose.bind(null, [edit, { ...remove, path }], saved, previous), /路径与其他改动冲突/);
    assert.equal(existsSync(join(root, path)), false);
}

function protectDraftBaseline(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = 'draft.md';
    const previous = prepareChanges(root, [{ path, before: '', after: '草案原文' }], saved);
    const edit = { path, before: '原文', after: '修订' };
    const changes = prepareChanges(root, [create, edit], saved, previous);
    const file = join(root, path);
    writeFileSync(file, '用户另存的内容');

    assert.throws(checkBaseline.bind(null, root, changes, saved), /磁盘上已有“draft\.md”/);
    assert.throws(applyChanges.bind(null, root, changes, saved), /磁盘上已有/);
    assert.throws(prepareChanges.bind(null, root, [edit], saved, previous), /磁盘文件“draft\.md”/);
    assert.equal(existsSync(join(root, create.path)), false);
    assert.equal(readFileSync(file, 'utf8'), '用户另存的内容');

    const diskEdit = { ...edit, before: '用户' };
    assert.deepEqual(prepareChanges(root, [diskEdit], saved, previous), prepareChanges(root, [diskEdit], saved));
}

function limitDraftRevisions(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = 'large.md';
    const draft = { path, before: '', after: 'a'.repeat((8 * 1024 * 1024) - 3) + 'old' };
    const previous = prepareChanges(root, [draft], saved);
    const edit = { path, before: 'old', after: 'longer' };
    const tooMany = Array(257).fill(edit);
    const propose = prepareChanges.bind(null, root);

    assert.throws(propose.bind(null, tooMany, saved, previous), /256 项/);
    assert.throws(propose.bind(null, [edit], saved, previous), /8 MiB/);
    assert.throws(propose.bind(null, [{ ...edit, after: 'old' }], saved, previous), /不能为空/);

    const changes = prepareChanges(root, [{ ...edit, after: 'new' }], saved, previous);
    assert.equal(changes[0].after.length, 8 * 1024 * 1024);
    assert.equal(existsSync(join(root, path)), false);
}

test('合成候选新文件仍限制原始提案数和完整文件大小，拒绝无变化修改', limitDraftRevisions);
test('上轮候选的新文件可分段修订，按首次出现顺序复审全文，不带入未选用文件', revisePendingFiles);
test('候选缺失、重名、版本无效或已存在时拒绝作为新文件，写入阶段不接受片段', rejectUnverifiedDrafts);
test('候选片段必须唯一、不重叠，不能和整份新建、删除或重命名混用', rejectConflictingDraftEdits);
test('复审前后出现同名磁盘文件时以磁盘为准，不允许用候选覆盖', protectDraftBaseline);

function restoreEarlierFiles(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const first = join(root, 'first');
    const locked = join(root, 'locked');
    writeFileSync(first, 'old');
    writeFileSync(locked, 'old');
    const edit = { path: 'first', before: 'old', after: 'new' };
    const changes = prepareChanges(root, [edit, create, { ...edit, path: 'locked' }], saved);
    chmodSync(locked, 0o444);

    try {
        assert.throws(applyChanges.bind(null, root, changes, saved), Problem);
        assert.equal(readFileSync(first, 'utf8'), 'old');
        assert.equal(readFileSync(locked, 'utf8'), 'old');
        assert.equal(existsSync(join(root, 'new')), false);
    } finally {
        chmodSync(locked, 0o644);
    }
}

function restoreRemovedFiles(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const locked = join(root, 'locked');
    writeFileSync(locked, 'old');
    writeFileSync(join(root, remove.path), 'obsolete');
    writeFileSync(join(root, move.path), 'original');
    const changes = prepareChanges(root, [move, remove, { ...remove, path: 'locked' }], saved);
    chmodSync(locked, 0o444);

    try {
        assert.throws(applyChanges.bind(null, root, changes, saved), Problem);
        assert.equal(readFileSync(locked, 'utf8'), 'old');
        assert.equal(existsSync(join(root, 'lib')), false);
        assert.equal(readFileSync(join(root, move.path), 'utf8'), 'original');
        assert.equal(readFileSync(join(root, remove.path), 'utf8'), 'obsolete');
    } finally {
        chmodSync(locked, 0o644);
    }
}

test('project rolls back earlier writes on a read-only Windows destination', {
    skip: process.platform !== 'win32'
}, restoreEarlierFiles);

test('project restores removed and renamed files when a later deletion fails', restoreRemovedFiles);

function verifyInterruptedBatch(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const path = join(root, 'a');
    writeFileSync(path, 'old');
    const changes = prepareChanges(root, [create, { path: 'a', before: 'old', after: 'new' }], saved);
    const altered = { ...changes[1], after: 'different' };

    assert.throws(applyChanges.bind(null, root, [changes[0], altered], saved), Problem);
    assert.equal(existsSync(join(root, 'new')), false);
    assert.equal(alreadyApplied(root, [], saved), false);
    writeFileSync(path, 'new');
    assert.equal(alreadyApplied(root, changes, saved), false);

    const unsafe = { ...changes[1], path: '../outside' };
    assert.throws(alreadyApplied.bind(null, root, [changes[0], unsafe], saved), Problem);

    mkdirSync(join(root, 'new'));
    writeFileSync(join(root, create.path), create.after);
    assert.equal(alreadyApplied(root, changes, saved), true);

    const legacy = { ...changes[1] };
    delete legacy.outputDigest;
    assert.equal(alreadyApplied(root, [changes[0], legacy], saved), false);
    writeFileSync(path, 'new + manual');
    assert.equal(alreadyApplied(root, changes, saved), false);
    linkSync(path, join(root, 'other'));
    assert.throws(alreadyApplied.bind(null, root, changes, saved), Problem);
}

test('project recognizes only complete reviewed outputs after interruption', verifyInterruptedBatch);

function removeAndRename(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const source = join(root, move.path);
    const destination = join(root, move.destination);
    const obsolete = join(root, remove.path);
    const text = '\uFEFF甲\r\n乙';
    writeFileSync(source, text);
    writeFileSync(obsolete, '');
    const changes = prepareChanges(root, [move, remove], saved);

    assert.equal(changes[0].before, text);
    assert.equal(changes[0].after, text);
    assert.equal(changes[1].after, '');
    checkBaseline(root, changes, saved);
    assert.equal(existsSync(join(root, 'lib')), false);
    assert.equal(alreadyApplied(root, changes, saved), false);
    writeFileSync(source, 'concurrent');
    assert.throws(checkBaseline.bind(null, root, changes, saved), Problem);
    assert.throws(applyChanges.bind(null, root, changes, saved), Problem);
    writeFileSync(source, text);
    applyChanges(root, changes, saved);

    assert.equal(existsSync(source), false);
    assert.equal(existsSync(obsolete), false);
    assert.equal(readFileSync(destination, 'utf8'), text);
    assert.equal(alreadyApplied(root, changes, saved), true);
    writeFileSync(source, text);
    assert.equal(alreadyApplied(root, changes, saved), false);
    assert.throws(checkBaseline.bind(null, root, [changes[0]], saved), Problem);
    assert.throws(applyChanges.bind(null, root, [changes[0]], saved), Problem);
    assert.equal(readFileSync(destination, 'utf8'), text);
}

function rejectOperationConflicts(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    assert.throws(prepareChanges.bind(null, root, [remove], saved), Problem);
    assert.throws(prepareChanges.bind(null, root, [move], saved), Problem);
    writeFileSync(join(root, move.path), 'original');
    writeFileSync(join(root, remove.path), 'other');
    const edit = { path: move.path, before: 'original', after: 'changed' };
    const target = { ...create, path: move.destination };

    for (const batch of [
        [move, edit], [edit, move], [move, target], [target, move], [remove, remove],
        [move, { ...create, path: 'lib' }], [{ ...move, destination: remove.path }],
        [{ ...move, after: 'modified' }], [{ ...move, destination: 'SOURCE' }],
        [{ ...remove, before: 'stale' }], [{ ...remove, destination: 'other' }],
        [{ ...edit, operation: 'unknown' }], [{ operation: 'rename', path: move.path }]
    ]) {
        assert.throws(prepareChanges.bind(null, root, batch, saved), Problem);
    }
}

function editLargeBatch(): void {

    using temporary = mkdtempDisposableSync(prefix);
    const root = temporary.path;
    const saved = join(root, 'Saved');
    const large = join(root, 'large');
    const padding = 'a'.repeat(8 * 1024 * 1024 - 3);
    writeFileSync(large, padding + 'old');
    const batch = [{ path: 'large', before: 'old', after: 'new' }];

    for (let index = 1; index < 256; index++) {
        batch.push({ ...create, path: 'new/' + index });
    }

    assert.throws(prepareChanges.bind(null, root, [...batch, create], saved), Problem);
    assert.throws(prepareChanges.bind(null, root, [{ ...batch[0], after: 'longer' }], saved), Problem);
    const changes = prepareChanges(root, batch, saved);
    applyChanges(root, changes, saved);
    assert.equal(readFileSync(large, 'utf8'), padding + 'new');
    assert.equal(alreadyApplied(root, changes, saved), true);
}

test('project checks deletion and rename baselines and recognizes completed operations', removeAndRename);
test('project rejects ambiguous file operations and conflicting paths', rejectOperationConflicts);
test('project supports 256 changes with local edits in an 8 MiB file', editLargeBatch);
