import { posix } from 'node:path';

export function canonical(raw: string) {

  let value = raw.replaceAll('\\', '/').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '');
  const bUnc = value.startsWith('//');

  if (bUnc || /^[a-z]:\//i.test(value)) {
    value = value.toLowerCase();
  }

  if (value) {
    value = posix.normalize(value).replace(/\/$/, '') || '/';

    if (bUnc) {
      value = '/' + value;
    }
  }

  return value;
}

export function includesPath(root: string, cwd: string) {

  const base = canonical(root);
  const full = canonical(cwd);
  let bMatches = false;

  if (base) {
    const prefix = base === '/' ? '/' : base + '/';
    bMatches = full === base || full.startsWith(prefix);
  }

  return bMatches;
}

export function projectName(path: string) {

  return posix.basename(path.replaceAll('\\', '/')) || '未知';
}
