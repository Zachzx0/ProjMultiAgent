import { openSync, writeSync, closeSync, statSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { strict as assert } from 'node:assert';
import { Store } from '../packages/database/store';
import { Queries } from '../packages/database/query';
import { defaultQuery, blankSession } from '../packages/protocol/types';
import { Synchronizer } from '../packages/session-reader/sync';

mkdirSync('.sandbox', { recursive: true });
const home = mkdtempSync(resolve('.sandbox/performance-'));
const base = join(home, 'sessions');
mkdirSync(base);
const file = join(base, 'rollout-large.jsonl');
const store = new Store(join(home, 'bench.sqlite'), 'test');
const queries = new Queries(store);
const reader = new Synchronizer(store, home);
const start = performance.now();

function buildSessions() {

  for (let index = 0; index < 9999; index += 1) {
    const id = 'sample-' + index;
    const cwd = 'D:/Work/' + (index % 12);
    const title = '工程开发记录 ' + index;
    store.upsert({ ...blankSession(id), title, cwd, created: 1782300000000 + index }, '合成数据');
    let text = '验证消息 ' + index;

    if (index % 52 === 0) {
      text += ' 引导 GuideController.ts';
    }

    store.append(id, { role: 'user', text, time: 1782300000000 + index, seq: 0 });
    store.refreshSummary(id);
  }
}

function makeLarge() {

  const fd = openSync(file, 'wx');
  const header = { type: 'session_meta', payload: { id: 'large', cwd: 'D:/Work/Shared', originator: 'Codex Desktop' } };
  let bytes = writeSync(fd, JSON.stringify(header) + '\n');
  let lines = 0;
  const repeated = 'process job | reading objects and updating the current section · 本地性能测试 '.repeat(52);

  while (bytes < 100 * 1024 * 1024) {
    const text = lines % 729 === 0 ? '引导 GuideController.ts ' + repeated : repeated;
    const payload = { type: 'agent_message', message: lines + ' ' + text };
    const data = { type: 'event_msg', payload, timestamp: new Date(1782300010000 + lines).toISOString() };
    bytes += writeSync(fd, JSON.stringify(data) + '\n');
    lines += 1;
  }

  closeSync(fd);
  return lines;
}

function compare(left: number, right: number) {

  return left - right;
}

function sample(q: string) {

  const times = [];
  const query = { ...defaultQuery(), q };
  let total = 0;

  for (let index = 0; index < 22; index += 1) {
    const begin = performance.now();
    const result = queries.list(query);
    total = result.total;
    JSON.stringify(result);
    const elapsed = performance.now() - begin;

    if (index >= 2) {
      times.push(Math.round(elapsed * 10) / 10);
    }
  }

  times.sort(compare);
  return { q, total, p50: times[9], p95: times[18], max: times[19] };
}

async function benchmark() {

  store.transaction(buildSessions);
  const lines = makeLarge();
  const build = performance.now();
  await reader.rescan();
  const done = performance.now();
  const list = queries.list(defaultQuery());
  const first = performance.now() - done;
  assert.equal(list.total, 10000);
  assert.equal(queries.detail('large').messages.length, 60);
  const timings = [sample(''), sample('引导'), sample('GuideController.ts'), sample('NoMatchingIdentifier')];
  assert.equal(timings[1].total, 194);
  assert.equal(timings[2].total, 194);
  await reader.rescan();
  assert.equal(reader.bytes, 0);
  const result = {
    cpu: cpus()[0].model, memoryGiB: Math.round(totalmem() / (1024 ** 3)), node: process.version, platform: process.platform,
    sessionCount: list.total, largeBytes: statSync(file).size, lines, seedMs: Math.round(build - start),
    indexMs: Math.round(done - build), firstMs: Math.round(first * 10) / 10, timings,
  };
  console.log(result);
  writeFileSync('.sandbox/bench.json', JSON.stringify(result, null, 2));
  store.close();
}

void benchmark();
