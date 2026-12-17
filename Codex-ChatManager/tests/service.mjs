import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

export async function launch(bDemo = true, env = {}) {

  const server = resolve(process.env.HUB_SERVER || 'plugins/codex-hub/runtime/server.cjs');
  const args = [server, '--web', '--test-stdio'];

  if (bDemo) {
    args.push('--demo');
  } else if (!env.CODEX_HOME) {
    throw new Error('测试必须隔离 CODEX_HOME');
  }

  const child = spawn(process.execPath, args, {
    windowsHide: true, env: { ...process.env, ...env, CODEX_HUB_PORT: '0' }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  let url = '';

  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith('http://127.0.0.1:')) {
      url = line;
      break;
    }
  }

  if (!url) {
    throw new Error('服务没有返回启动地址');
  }

  return { child, url };
}

export async function shutdown(child) {

  if (child.exitCode === null) {
    const stopped = once(child, 'exit');
    child.stdin.end();
    await stopped;
  }
}

export async function api(url, name, args = {}, override = {}) {

  const target = new URL(url);
  const headers = {
    Authorization: 'Bearer ' + target.hash.slice(1),
    Origin: target.origin,
    'Content-Type': 'application/json',
    ...override,
  };
  return fetch(target.origin + '/api', { method: 'POST', headers, body: JSON.stringify({ name, args }) });
}
