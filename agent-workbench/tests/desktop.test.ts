import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { movedDesktopPath } from '../server/cli/desktop.js';
import type { CliConfig } from '../shared/cli.js';

function entry(executable: string): CliConfig {

    return {
        id: 'desktop', revision: 1, name: 'Codex', template: 'codex', executable,
        versionArgs: [], helpArgs: [], runArgs: [], resumeArgs: [], format: 'codex', models: []
    };
}

function placeholder(path: string): void {

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'fixture');
}

function desktopUpdates(): void {

    using temporary = mkdtempDisposableSync(join(tmpdir(), 'desktop lookup '));
    const local = temporary.path;
    const bin = join(local, 'OpenAI', 'Codex', 'bin');
    const original = entry(join(bin, 'deadbeef', 'codex.exe'));
    const previous = process.env.LOCALAPPDATA;
    const search = process.env.PATH;

    try {
        process.env.LOCALAPPDATA = local;
        process.env.PATH = local;
        placeholder(join(local, 'codex.exe'));
        placeholder(join(bin, 'not-a-hash', 'codex.exe'));
        assert.equal(movedDesktopPath(original), '');

        const older = join(bin, 'abcd1234', 'codex.exe');
        const newer = join(bin, 'B'.repeat(64), 'codex.exe');
        placeholder(older);
        utimesSync(older, 1000000000, 1000000000);
        placeholder(newer);
        assert.equal(movedDesktopPath(original), newer);
        assert.equal(movedDesktopPath({ ...original, template: 'custom' }), '');
        assert.equal(movedDesktopPath({ ...original, format: 'text' }), '');

        for (const hash of ['abcdef0', 'a'.repeat(65), 'abcdefgh']) {
            assert.equal(movedDesktopPath(entry(join(bin, hash, 'codex.exe'))), '');
        }

        assert.equal(movedDesktopPath(entry(join(local, 'deadbeef', 'codex.exe'))), '');
        assert.equal(movedDesktopPath(entry(join(bin, 'deadbeef', 'codex.cmd'))), '');

        const target = join(local, 'empty');
        mkdirSync(target);
        symlinkSync(target, join(bin, '12345678'), 'junction');
        assert.equal(movedDesktopPath(entry(join(bin, '12345678', 'codex.exe'))), '');

        mkdirSync(dirname(original.executable));
        assert.equal(movedDesktopPath(original), newer);
        placeholder(original.executable);
        assert.equal(movedDesktopPath(original), '');

        const redirected = join(local, 'redirected');
        mkdirSync(redirected);
        symlinkSync(join(local, 'OpenAI'), join(redirected, 'OpenAI'), 'junction');
        process.env.LOCALAPPDATA = redirected;
        const linked = join(redirected, 'OpenAI', 'Codex', 'bin', '1234abcd', 'codex.exe');
        assert.equal(movedDesktopPath(entry(linked)), '');
    } finally {
        if (previous === undefined) {
            delete process.env.LOCALAPPDATA;
        } else {
            process.env.LOCALAPPDATA = previous;
        }

        if (search === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = search;
        }
    }
}

test('only recover a missing Windows desktop Codex entry from its own installation', {
    skip: process.platform !== 'win32'
}, desktopUpdates);
