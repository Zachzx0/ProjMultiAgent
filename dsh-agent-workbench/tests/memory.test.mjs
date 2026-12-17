import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function loadBridge() {

    using temp = mkdtempDisposableSync(join(tmpdir(), 'memory-bridge-'));
    const outfile = join(temp.path, 'memory.mjs');
    await build({
        entryPoints: [join(import.meta.dirname, '../src/host/memory.ts')],
        bundle: true, format: 'esm', platform: 'node', target: 'node24', outfile
    });

    return await import(pathToFileURL(outfile).href);
}

const { MemoryBridge, validateMemoryRoot } = await loadBridge();
const signal = new AbortController().signal;
const fixture = String.raw`
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const lines = createInterface({ input: process.stdin });
const sequence = ['initialize', 'notifications/initialized', 'tools/call'];

for await (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    assert.equal(method, sequence.shift());

    if (method === 'notifications/initialized') {
        continue;
    }

    let result = { protocolVersion: '2024-11-05' };

    if (method === 'tools/call') {
        writeFileSync('call', JSON.stringify(params));
        const { query } = params.arguments;

        if (query === '等待') {
            writeFileSync('pid', String(process.pid));
            continue;
        }

        if (query === '超长') {
            process.stdout.write('x'.repeat(600000));
            continue;
        }

        let payload = { id: 'entry', duplicate: false };

        if (params.name === 'memory_search') {
            const matches = [{ content: '要求一' }, { content: '要求二' }];
            payload = { matches: query === '空' ? [] : matches };
        }

        result = { content: [{ type: 'text', text: JSON.stringify(payload) }], isError: query === '错误' };
    }

    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
}`;

function install(root) {

    mkdirSync(join(root, 'bin'), { recursive: true });
    const info = { name: '@haitang/dsh-memory', bin: { 'dsh-memory-mcp': 'bin/dsh-memory-mcp.mjs' } };
    writeFileSync(join(root, 'package.json'), JSON.stringify(info));
    writeFileSync(join(root, 'bin', 'dsh-memory-mcp.mjs'), fixture);

    return new MemoryBridge(root);
}

async function operations() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'memory-test-'));
    const bridge = install(root.path);
    const request = { directory: root.path, query: '需求' };
    assert.deepEqual(await bridge.invoke('memorySearch', request, signal), { text: '要求一\n\n要求二' });
    const params = JSON.parse(readFileSync(join(root.path, 'call'), 'utf8'));
    assert.deepEqual(params, { name: 'memory_search', arguments: { scope: 'workspace', cwd: root.path, query: '需求' } });
    assert.deepEqual(await bridge.invoke('memorySearch', { ...request, query: '空' }, signal), { text: '' });

    const data = { directory: '', content: '确认的事实', confirmed: true };
    assert.deepEqual(await bridge.invoke('memorySave', data, signal), { text: '已保存记忆。' });
    const saved = JSON.parse(readFileSync(join(root.path, 'call'), 'utf8'));
    assert.deepEqual(saved, { name: 'memory_add', arguments: { scope: 'global', content: data.content } });
}

async function rejectUnsafe() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'memory-test-'));
    const bridge = install(root.path);
    assert.equal(validateMemoryRoot(''), '');
    assert.throws(validateMemoryRoot.bind(null, './relative'), { status: 400 });
    const data = { directory: '', content: '禁止保存' };
    await assert.rejects(bridge.invoke('memorySave', data, signal), { status: 400 });
    await assert.rejects(bridge.invoke('memorySave', { ...data, confirmed: true, allowSecret: true }, signal), { status: 400 });
    await assert.rejects(bridge.invoke('memorySearch', { query: '遗漏范围' }, signal), { status: 400 });
    await assert.rejects(bridge.invoke('memorySearch', { query: '无效范围', directory: ' ' }, signal), { status: 400 });
    await assert.rejects(bridge.invoke('memoryDelete', data, signal), { status: 400 });
    writeFileSync(join(root.path, 'package.json'), JSON.stringify({ name: 'wrong-package' }));
    await assert.rejects(bridge.invoke('memorySearch', { query: '测试', directory: '' }, signal), { status: 400 });
    assert.equal(existsSync(join(root.path, 'call')), false);
}

async function discover() {

    using home = mkdtempDisposableSync(join(tmpdir(), 'memory-test-'));
    const previous = process.env.DSH_HOME;
    const bridge = new MemoryBridge('');
    const params = { query: '需求', directory: '' };

    try {
        process.env.DSH_HOME = home.path;
        await assert.rejects(bridge.invoke('memorySearch', params, signal), { status: 422 });
        const path = join(home.path, 'profiles', 'desktop', 'node_modules', '@haitang', 'dsh-memory');
        install(path);
        await bridge.invoke('memorySearch', params, signal);
        const call = JSON.parse(readFileSync(join(path, 'call'), 'utf8'));
        assert.deepEqual(call, { name: 'memory_search', arguments: { scope: 'global', query: '需求' } });
    } finally {
        if (previous === undefined) {
            delete process.env.DSH_HOME;
        } else {
            process.env.DSH_HOME = previous;
        }
    }
}

async function abortChild() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'memory-test-'));
    const bridge = install(root.path);
    const controller = new AbortController();
    const params = { directory: '', query: '等待' };
    const pending = assert.rejects(bridge.invoke('memorySearch', params, controller.signal), { status: 409 });
    const marker = join(root.path, 'pid');
    const deadline = Date.now() + 5000;

    try {
        while (!existsSync(marker)) {
            assert.ok(Date.now() < deadline);
            await delay(20);
        }
    } finally {
        controller.abort();
        await pending;
    }

    const pid = Number(readFileSync(marker, 'utf8'));
    assert.throws(process.kill.bind(process, pid, 0), { code: 'ESRCH' });
}

async function invalidResponse() {

    using root = mkdtempDisposableSync(join(tmpdir(), 'memory-test-'));
    const bridge = install(root.path);
    const params = { directory: '', query: '错误' };
    await assert.rejects(bridge.invoke('memorySearch', params, signal), { status: 422 });
    await assert.rejects(bridge.invoke('memorySearch', { ...params, query: '超长' }, signal), { status: 413 });
}

test('记忆搜索只读选定工作目录，空结果可以直接显示，确认后可保存全局记忆', operations);
test('拒绝错误安装目录、未确认保存、越权参数和缺失范围', rejectUnsafe);
test('未配置安装路径时只查找桌面配置中的标准记忆插件', discover);
test('取消记忆请求时等待子进程退出', abortChild);
test('限制插件返回大小并识别工具拒绝', invalidResponse);
