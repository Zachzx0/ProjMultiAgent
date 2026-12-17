import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function configureFixture(root, id) {

    const cli = join(root, 'node_modules', 'fixture');
    mkdirSync(cli, { recursive: true });
    copyFileSync(new URL('./model.cjs', import.meta.url), join(cli, 'main.cjs'));
    const executable = join(root, 'mock.cmd');
    writeFileSync(executable, '"%_prog%" "%dp0%\\node_modules\\fixture\\main.cjs" %*');
    const config = {
        id, revision: 1, name: 'Local test', template: 'custom', format: 'json', executable,
        versionArgs: ['--version'], helpArgs: ['--help'],
        runArgs: ['run', '--model', '{model}'], resumeArgs: ['run', '--model', '{model}', '--resume', '{session}'],
        models: [{ provider: 'mock', model: 'lead' }, { provider: 'mock', model: 'worker' }, { provider: 'mock', model: 'review' }]
    };
    const core = join(root, 'data', 'agent-workbench', 'Saved', 'Core');
    mkdirSync(core, { recursive: true });

    const check = { bReady: false, version: '', message: '', checkedAt: '' };
    const registry = { schema: 1, entries: [{ config, check, verifications: [] }] };
    writeFileSync(join(core, 'cli-configs.json'), JSON.stringify(registry));
}
