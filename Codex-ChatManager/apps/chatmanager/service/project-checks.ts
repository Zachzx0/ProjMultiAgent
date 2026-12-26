import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ProjectIntent, ProjectResult, RecipeInfo } from '../../../packages/chatmanager/project';
import { digest } from './context';
import { sourceFolder, sourceText } from './source-inspection';
import { localEnvironment, program, redact, runLocal } from './project-process';

interface Recipe extends RecipeInfo {
  executable: string;

  args: string[];
}

export interface BuildPlan {
  label: string;

  text: string;

  fingerprint: string;

  binary: string;

  cwd: string;

  args: string[];
}

function npmRecipes(content: string) {

  const schema = z.object({ scripts: z.record(z.string(), z.string()).default({}) });
  const { scripts } = schema.parse(JSON.parse(content.replace(/^\uFEFF/u, '')));
  const recipes: Recipe[] = [];

  for (const [name, script] of Object.entries(scripts)) {
    if (!/^(?:[\w.-]+:)?(?:build|compile|typecheck|test|check|verify|lint)(?:[:_-][\w:.-]+)?$/iu.test(name)) {
      continue;
    }

    if (name.length > 110) {
      continue;
    }

    if (/\b(?:git(?:\.exe)?|gh|glab)\b/iu.test(script)) {
      continue;
    }

    const action = /^(?:[\w.-]+:)?(?:build|compile|typecheck)(?:$|[:_-])/iu.test(name) ? 'build' : 'test';
    recipes.push({
      action, id: 'npm:' + name, label: 'npm run ' + name, detail: script,
      executable: 'npm', args: ['--ignore-scripts', '--offline', 'run', name],
    });
  }

  return recipes;
}

function fixedRecipe(action: string, command: string): Recipe {

  const [executable, ...args] = command.split(' ');
  return { id: command, label: command, detail: '', action, executable, args };
}

function buildOptions(root: string, folder: string) {

  const cwd = sourceFolder(root, folder);
  const names = readdirSync(cwd);
  const recipes: Recipe[] = [];

  if (names.includes('package.json')) {
    const base = folder.replace(/\/$/u, '');

    const bRoot = !base || base === '.';

    const file = bRoot ? 'package.json' : base + '/package.json';
    recipes.push(...npmRecipes(sourceText(root, file)));
  }

  if (names.includes('Cargo.toml')) {
    recipes.push(fixedRecipe('build', 'cargo build --offline'), fixedRecipe('test', 'cargo test --offline'));
  }

  if (names.includes('go.mod')) {
    recipes.push(fixedRecipe('build', 'go build ./...'), fixedRecipe('test', 'go test ./...'));
  }

  if (names.includes('CMakeLists.txt')) {
    recipes.push(fixedRecipe('build', 'cmake --build build'), fixedRecipe('test', 'ctest --test-dir build --output-on-failure'));
  }

  if (names.some(dotnetFile)) {
    recipes.push(fixedRecipe('build', 'dotnet build --no-restore'), fixedRecipe('test', 'dotnet test --no-restore'));
  }

  if (names.includes('pyproject.toml') || names.includes('pytest.ini')) {
    recipes.push(fixedRecipe('test', 'python -m pytest'));
  }

  if (names.includes('package.json') || names.some(nodeTest)) {
    recipes.push(fixedRecipe('test', 'node --test'));
  }

  return { cwd, recipes };
}

function dotnetFile(name: string) {

  return /\.(?:slnx?|[cf]sproj)$/iu.test(name);
}

function nodeTest(name: string) {

  return /(?:^test|\.test)\.[cm]?js$/iu.test(name);
}

function info(recipe: Recipe): RecipeInfo {

  const { id, action, label, detail } = recipe;
  return { id, action, label, detail: redact(detail) };
}

export function inspectRecipes(root: string, folder: string): ProjectResult {

  const { recipes } = buildOptions(root, folder);
  const text = recipes.length ? '选择本次要运行的命令。' : '这里没有可用的编译或测试入口，请选择包含项目配置的子目录。';
  return { text, recipes: recipes.map(info) };
}

function sameRecipe(intent: ProjectIntent, recipe: Recipe) {

  return recipe.id === intent.recipe && recipe.action === intent.action;
}

function npmPath() {

  const path = dirname(process.execPath);
  const locations = [
    join(path, 'node_modules/npm/bin/npm-cli.js'),
    join(path, '../lib/node_modules/npm/bin/npm-cli.js'),
    join(path, '../share/nodejs/npm/bin/npm-cli.js'),
  ];
  const entry = locations.find(existsSync);

  if (!entry) {
    throw new Error('未找到当前 Node.js 配套的 npm。');
  }

  return entry;
}

export function prepareBuild(root: string, intent: ProjectIntent): BuildPlan {

  const { cwd, recipes } = buildOptions(root, intent.folder);
  const recipe = recipes.find(sameRecipe.bind(null, intent));

  if (!recipe) {
    throw new Error('没有这个编译或测试入口，请刷新命令清单。');
  }

  const args = [...recipe.args];
  let binary = process.execPath;

  if (recipe.executable === 'npm') {
    args.unshift(npmPath(), '--prefix', cwd);
  } else if (recipe.executable !== 'node') {
    binary = program(root, recipe.executable);
  }

  const label = recipe.label;
  const text = [
    label, '工作目录 ' + cwd, '程序 ' + binary, '参数 ' + JSON.stringify(args), recipe.detail,
    '项目脚本以本机用户权限运行，可能生成文件或启动子进程。只运行你信任的项目。此次不授权提交、推送或验收。',
  ].filter(Boolean).join('\n');
  const fingerprint = digest([intent, text]);
  return { label, text, fingerprint, binary, cwd, args };
}

export async function runBuild(plan: BuildPlan, signal: AbortSignal) {

  const env = localEnvironment();
  // 阻止项目工具误用当前仓库和凭据。仅运行用户核对过的本机入口，不把此环境配置视为系统沙箱。
  env.GIT_DIR = join(process.execPath, 'no-repository');
  env.GIT_ALLOW_PROTOCOL = '';
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
  env.CI = 'true';
  env.NO_COLOR = '1';
  const { binary, cwd, args } = plan;
  const result = await runLocal({ binary, cwd, args, env, timeout: 1800000, maxBytes: 65536, bKeepTail: true }, signal);
  const output = redact([result.out, result.error].filter(Boolean).join('\n')).trim().slice(-12000);
  const text = '退出码 ' + result.code + '\n' + output;

  if (result.code !== 0) {
    throw new Error(text);
  }

  return text;
}
