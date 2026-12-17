import { readFile, realpath, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';

const seen = new Set();
const notices = [];

async function resolvePackage(directory, name) {

  let path = directory;
  let result = '';

  while (path !== dirname(path)) {
    try {
      result = await realpath(join(path, 'node_modules', name));
      break;
    } catch {
      path = dirname(path);
    }
  }

  return result;
}

async function licenses(directory, names) {

  for (const name of names) {
    const path = await resolvePackage(directory, name);

    if (!path) {
      continue;
    }

    if (seen.has(path)) {
      continue;
    }

    seen.add(path);
    const meta = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
    const text = [meta.name + ' ' + meta.version + ' · ' + String(meta.license ?? '')];

    for (const file of await readdir(path)) {
      if (/^(?:licen[cs]e|notice|copying)(?:\.(?:md|txt|rst))?$/i.test(file)) {
        text.push(await readFile(join(path, file), 'utf8'));
      }
    }

    notices.push(text.join('\n\n'));
    await licenses(path, Object.keys(meta.dependencies ?? {}));
  }
}

export async function noticesForRuntime(destination) {

  const root = resolve('.');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await licenses(root, Object.keys(manifest.dependencies));
  await writeFile(destination, notices.sort().join('\n\n---------------------------------------------\n\n'));
}
