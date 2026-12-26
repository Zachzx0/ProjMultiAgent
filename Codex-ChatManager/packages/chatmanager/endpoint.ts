import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PROTOCOL } from './protocol';

export function configuredDirectory() {

  const base = process.env.LOCALAPPDATA || join(homedir(), '.local', 'share');
  return resolve(process.env.CHATMANAGER_HOME || join(base, 'ChatManager', 'phase1'));
}

export function dataDirectory() {

  const path = configuredDirectory();
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return realpathSync.native(path);
}

function provisionKey(file: string) {

  try {
    writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
}

export async function userKey(directory: string) {

  const file = join(directory, 'local.key');
  provisionKey(file);
  let key = readFileSync(file);

  // 同时冷启动时，先创建文件的进程可能还未写完。
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (key.length === 32) {
      break;
    }

    await wait(20);
    key = readFileSync(file);
  }

  if (key.length !== 32) {
    throw new Error('本机连接凭据不完整，未启动第二个后台。');
  }

  return key;
}

export function endpoint(directory: string) {

  const suffix = createHash('sha256').update(directory).digest('hex').slice(0, 32);
  let address = join(directory, 'service.sock');

  if (process.platform === 'win32') {
    address = '\\\\.\\pipe\\chatmanager-' + suffix;
  }

  return address;
}

export function proof(key: Buffer, role: string, challenge: string) {

  return createHmac('sha256', key).update(JSON.stringify([PROTOCOL, role, challenge])).digest('hex');
}

export function checkProof(key: Buffer, role: string, challenge: string, response: string) {

  const expected = Buffer.from(proof(key, role, challenge));
  const received = Buffer.from(response);

  if (received.length !== expected.length) {
    throw new Error('本机连接验证失败。');
  }

  if (!timingSafeEqual(received, expected)) {
    throw new Error('无法核实本机后台或客户端的身份。');
  }
}
