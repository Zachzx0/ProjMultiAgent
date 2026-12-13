import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempDisposableSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recommendProfile } from '../server/advisor.js';
import { CliService } from '../server/cli/service.js';
import { chooseModel, type CliChoice, type CliEntry } from '../shared/cli.js';

const signal = new AbortController().signal;
const fixture = String.raw`
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const args = process.argv.slice(2);
const model = args[1];

function reply(text, actual) {

    console.log(JSON.stringify({ text, sessionId: 'demo', model: actual }));
}

function recommend(prompt) {

    assert.deepEqual(readdirSync('.'), []);
    const { proof, evidence } = JSON.parse(prompt.split('\n').pop());
    assert.deepEqual(evidence, {
        'package.json': ['scripts.build'],
        'ProjectSettings/ProjectVersion.txt': ['m_EditorVersion: 2022.3.4f1'],
        'Demo.uproject': ['EngineAssociation": "5.4'],
        'Jenkinsfile': ['-executeMethod BuildScripts.BuildWindows'],
        'README.md': ['npm run build']
    });

    const build = { file: 'npm', args: ['run', 'build'], cwd: '.', minutes: 10 };
    const profile = { name: 'Demo', build };

    if (model === 'invalid') {
        build.minutes = -1;
    }

    const receipt = { proof, profile, rationale: '依据 package.json 的 build 脚本' };

    if (model === 'forged') {
        receipt.proof = 'wrong';
    }

    reply(JSON.stringify(receipt), model === 'mismatch' ? 'other' : model);
}

if (args[0] === '--version') {
    console.log('v1.2.3');
} else if (args[0] === '--help') {
    console.log('--model');
} else {
    const prompt = readFileSync(0, 'utf8').trim();

    if (prompt.startsWith('Output exactly')) {
        reply(prompt.split(' ').pop(), model);
    } else {
        recommend(prompt);
    }
}
`;

async function register(cli: CliService, root: string, model: string): Promise<CliChoice> {

    const folder = join(root, 'node_modules', model);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'mock.cjs'), fixture);
    const executable = join(root, model + '.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\' + model + '\\mock.cjs" %*');

    const entry = await cli.handle('/api/cli/save', {
        id: '', revision: 0, template: 'custom', name: model, executable, format: 'json',
        versionArgs: ['--version'], helpArgs: ['--help'], runArgs: ['--model', '{model}'],
        resumeArgs: [], models: [{ provider: 'fixture', model }]
    }, signal) as CliEntry;

    return chooseModel(entry.config, entry.config.models[0]);
}

async function verifyAdvisor(): Promise<void> {

    using temp = mkdtempDisposableSync(join(tmpdir(), 'advisor '));
    const root = join(temp.path, 'saved');
    mkdirSync(join(root, 'Core'), { recursive: true });
    writeFileSync(join(root, 'Core', 'cli-configs.json'), JSON.stringify({ schema: 1, entries: [] }));
    const cli = new CliService(root);
    const directory = join(temp.path, 'project');
    mkdirSync(directory);
    const choice = await register(cli, root, 'demo');

    await assert.rejects(recommendProfile(root, root, choice, cli, signal), /存储/);
    await assert.rejects(recommendProfile(directory, root, choice, cli, signal), /线索/);

    mkdirSync(join(directory, 'ProjectSettings'));
    writeFileSync(join(directory, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 2022.3.4f1');
    writeFileSync(join(directory, 'Demo.uproject'), '{"EngineAssociation": "5.4"}');
    writeFileSync(join(directory, 'Jenkinsfile'), 'Unity.exe -batchmode -executeMethod BuildScripts.BuildWindows');
    writeFileSync(join(directory, 'package.json'), '{"scripts":{"build":"echo secret"}}');
    writeFileSync(join(directory, 'README.md'), 'npm run build\npassword=abc npm test');
    writeFileSync(join(directory, '.env'), 'token=abc');
    writeFileSync(join(temp.path, 'BUILD.md'), 'dotnet build');
    linkSync(join(temp.path, 'BUILD.md'), join(directory, 'TEST.md'));
    symlinkSync(temp.path, join(directory, 'docs'), 'junction');
    const before = readdirSync(directory);

    const result = await recommendProfile(directory, root, choice, cli, signal);
    assert.equal(result.profile.name, 'Demo');
    assert.deepEqual(result.profile.build, { file: 'npm', args: ['run', 'build'], cwd: '.', minutes: 10 });
    assert.match(result.rationale, /package.json/);

    const forged = await register(cli, root, 'forged');
    await assert.rejects(recommendProfile(directory, root, forged, cli, signal), /回执/);

    const mismatch = await register(cli, root, 'mismatch');
    await assert.rejects(recommendProfile(directory, root, mismatch, cli, signal), /实际模型/);

    const invalid = await register(cli, root, 'invalid');
    await assert.rejects(recommendProfile(directory, root, invalid, cli, signal));
    assert.deepEqual(readdirSync(directory), before);
}

test('推荐只发送限定的构建线索，校验模型、回执和命令后返回未保存的配置', verifyAdvisor);
