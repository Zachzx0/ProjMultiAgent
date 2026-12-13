import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const manifest = {
    name: 'workbench-calculator',
    private: true,
    type: 'module',
    scripts: {
        build: 'node --check calculator.js && node --check calculator.test.js',
        test: 'node --test calculator.test.js'
    }
};

const calculator = `export function add(left, right) {

    return left + right;
}
`;

const tests = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add } from './calculator.js';

function checkAddition() {

    assert.equal(add(2, 3), 5);
    assert.equal(add(-4, 4), 0);
}

test('整数加法', checkAddition);
`;

function writeExample(directory) {

    writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(join(directory, 'calculator.js'), calculator);
    writeFileSync(join(directory, 'calculator.test.js'), tests);
    writeFileSync(join(directory, 'old.txt'), '计算示例：2 + 3 = 5\n');
    writeFileSync(join(directory, 'obsolete.txt'), '旧版计算器的发布说明。\n');
}

function gitEnvironment() {

    const env = { ...process.env };

    for (const key of Object.keys(env)) {
        if (/^GIT_/i.test(key)) {
            delete env[key];
        }
    }

    env.GIT_CONFIG_NOSYSTEM = '1';
    env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';

    return env;
}

function createBaseline(directory) {

    const options = { cwd: directory, env: gitEnvironment(), windowsHide: true, stdio: 'pipe' };
    const args = ['-c', 'core.hooksPath=.git/disabled-hooks', '-c', 'commit.gpgSign=false'];
    execFileSync('git', [...args, 'init', '--template=', '--initial-branch=main'], options);

    for (const [key, value] of [
        ['user.name', 'Workbench Example'],
        ['user.email', 'example@example.invalid'],
        ['core.hooksPath', '.git/disabled-hooks'],
        ['commit.gpgSign', 'false'],
        ['tag.gpgSign', 'false']
    ]) {
        execFileSync('git', [...args, 'config', '--local', key, value], options);
    }

    execFileSync('git', [...args, 'add', '--', '.'], options);
    execFileSync('git', [...args, 'commit', '-m', 'Initial calculator with addition'], options);
}

const directory = mkdtempSync(resolve(tmpdir(), 'Workbench 计算器-'));
writeExample(directory);
createBaseline(directory);
console.log(directory);
