import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function git(directory, ...args) {

  const cwd = resolve(directory);
  assert.ok(cwd.startsWith(resolve('.sandbox', 'cm-')));
  const env = { ...process.env };

  for (const key of Object.keys(env)) {
    if (/^GIT_/iu.test(key)) {
      delete env[key];
    }
  }

  env.GIT_CEILING_DIRECTORIES = resolve('.sandbox');
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true }).trim();
}

export function initRepository(directory, hooks, branch = 'main') {

  git(directory, 'init', '--initial-branch=' + branch);
  assert.equal(resolve(git(directory, 'rev-parse', '--show-toplevel')), resolve(directory));

  git(directory, 'config', 'user.name', 'ChatManager Test');
  git(directory, 'config', 'user.email', 'test@example.invalid');
  git(directory, 'config', 'core.hooksPath', hooks);
  git(directory, 'config', 'core.autocrlf', 'false');
  git(directory, 'config', 'commit.gpgSign', 'false');
}

export function setup(rig) {

  const { alpha, root } = rig;
  const origin = join(root, 'origin.git');
  const hooks = join(root, 'hooks');
  mkdirSync(hooks);
  mkdirSync(origin);
  git(origin, 'init', '--bare', '--initial-branch=main');
  initRepository(alpha, hooks);
  git(alpha, 'remote', 'add', 'origin', origin);

  const scripts = {
    build: 'node --check src/a.mjs', test: 'node --test sample.test.mjs', 'test:fail': 'node --check missing.mjs',
    'test:stop': 'node stop.mjs', 'test:git': 'git push', deploy: 'node --version',
  };
  writeFileSync(join(alpha, 'package.json'), JSON.stringify({ name: 'sample', scripts }));
  mkdirSync(join(alpha, 'src'));
  writeFileSync(join(alpha, 'src', 'a.mjs'), 'export const answer = 87654;\n');
  writeFileSync(join(alpha, 'sample.test.mjs'), "import { strict as assert } from 'node:assert';\nassert.equal(2 + 2, 4);\n");
  writeFileSync(join(alpha, 'stop.mjs'), "import { setTimeout as wait } from 'node:timers/promises';\nawait wait(15000);\n");
  writeFileSync(join(alpha, 'other.txt'), 'original\n');
  writeFileSync(join(alpha, 'remove.txt'), 'remove\n');
  git(alpha, 'add', '--', 'src/a.mjs', 'package.json', 'other.txt', 'remove.txt', 'sample.test.mjs', 'stop.mjs');
  git(alpha, 'commit', '-m', 'fixture-only');

  writeFileSync(join(alpha, 'other.txt'), 'unrelated\n');
  git(alpha, 'add', '--', 'other.txt');
  writeFileSync(join(alpha, '一 文件.txt'), 'new synthetic data\n');
  writeFileSync(join(alpha, '.env'), 'DO_NOT_DISCLOSE');
  writeFileSync(join(alpha, 'credentials.json'), 'DO_NOT_DISCLOSE');
  return origin;
}
