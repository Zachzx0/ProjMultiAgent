import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { addAbortListener } from 'node:events';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { Problem } from '../../../agent-workbench/server/problem.js';

const entry = 'bin/dsh-memory-mcp.mjs';
const packageName = '@haitang/dsh-memory';
const manifest = z.object({
    name: z.literal(packageName),
    bin: z.object({ 'dsh-memory-mcp': z.enum([entry, './' + entry]) })
});
const response = z.object({ jsonrpc: z.literal('2.0'), id: z.number(), result: z.object({}).passthrough() });
const toolResult = z.object({
    isError: z.boolean().optional(),
    content: z.tuple([z.object({ type: z.literal('text'), text: z.string() })])
});
const searchResult = z.object({ matches: z.array(z.object({ content: z.string() })) });
const savedResult = z.object({ id: z.string(), duplicate: z.boolean() });
const fields = z.object({ directory: z.string() });
const search = fields.extend({ query: z.string().trim().min(1).max(2000) }).strict();
const save = fields.extend({ content: z.string().trim().min(1).max(16000), confirmed: z.literal(true) }).strict();

function requireLocal(path: string): void {

    if (!isAbsolute(path)) {
        throw new Problem(400, '请选择本机绝对路径。');
    }

    if (process.platform === 'win32') {
        if (!/^[a-z]:[\\/]/i.test(path)) {
            throw new Problem(400, '请选择本机磁盘上的目录。');
        }
    }
}

export function validateMemoryRoot(root: string): string {

    let directory = '';

    if (root.trim()) {
        requireLocal(root.trim());

        try {
            directory = realpathSync.native(root.trim());
            requireLocal(directory);
            const file = join(directory, 'package.json');
            const script = join(directory, entry);

            const info = lstatSync(file);

            if (!info.isFile()) {
                throw new Problem(400, '记忆插件缺少包信息。');
            }

            if (info.size > 256 * 1024) {
                throw new Problem(400, '记忆插件包信息过大。');
            }

            manifest.parse(JSON.parse(readFileSync(file, 'utf8')));

            if (!lstatSync(script).isFile()) {
                throw new Problem(400, '记忆插件缺少入口文件。');
            }

            if (realpathSync.native(script) !== script) {
                throw new Problem(400, '记忆插件入口不能重定向。');
            }
        } catch {
            throw new Problem(400, '请选择可信的 @haitang/dsh-memory 安装目录，确认包含 bin/dsh-memory-mcp.mjs。');
        }
    }

    return directory;
}

function installedRoot(root: string): string {

    let directory = validateMemoryRoot(root);

    if (!directory) {
        const configured = (process.env.DSH_HOME ?? '').trim();
        let home = configured || join(homedir(), '.dsh');

        if (/^~(?:[\\/]|$)/.test(home)) {
            home = join(homedir(), home.slice(1));
        }

        requireLocal(home);
        const candidate = join(home, 'profiles', 'desktop', 'node_modules', packageName);

        if (existsSync(candidate)) {
            directory = validateMemoryRoot(candidate);
        }
    }

    if (!directory) {
        throw new Problem(422, '请先安装 @haitang/dsh-memory，并配置记忆插件安装目录。');
    }

    return directory;
}

function scope(directory: string): Record<string, string> {

    let target: Record<string, string> = { scope: 'global' };

    if (directory) {
        requireLocal(directory);

        const stat = statSync(directory, { throwIfNoEntry: false });

        if (!stat) {
            throw new Problem(400, '记忆所属的工作目录不存在。');
        }

        if (!stat.isDirectory()) {
            throw new Problem(400, '记忆所属的工作目录不存在。');
        }

        target = { scope: 'workspace', cwd: resolve(directory) };
    }

    return target;
}

function memoryCall(action: string, data: Record<string, unknown>) {

    let call;

    if (action === 'memorySearch') {
        const input = search.safeParse(data);

        if (!input.success) {
            throw new Problem(400, '请指定记忆范围并输入不超过 2000 字的查询。');
        }

        const { directory, query } = input.data;
        call = { name: 'memory_search', arguments: { ...scope(directory), query } };
    } else if (action === 'memorySave') {
        const input = save.safeParse(data);

        if (!input.success) {
            throw new Problem(400, '请指定记忆范围并确认保存非空内容。');
        }

        const { directory, content } = input.data;
        call = { name: 'memory_add', arguments: { ...scope(directory), content } };
    } else {
        throw new Problem(400, '未知记忆操作。');
    }

    return call;
}

function formatMemory(action: string, result: unknown): string {

    const reply = toolResult.parse(result);

    if (reply.isError) {
        throw new Problem(422, '记忆插件拒绝了操作，请检查内容长度、敏感信息与存储权限。');
    }

    const payload = JSON.parse(reply.content[0].text);
    let text: string;

    if (action === 'memorySearch') {
        const { matches } = searchResult.parse(payload);
        const items: string[] = [];

        for (const match of matches) {
            items.push(match.content);
        }

        text = items.join('\n\n');
    } else {
        const saved = savedResult.parse(payload);
        text = saved.duplicate ? '相同记忆已存在。' : '已保存记忆。';
    }

    return text;
}

function memoryEnvironment(): NodeJS.ProcessEnv {

    const { HOME, USERPROFILE, SystemRoot, TEMP, TMP, DSH_MEMORY_DIR } = process.env;

    return { HOME, USERPROFILE, SystemRoot, TEMP, TMP, DSH_MEMORY_DIR, DSH_MEMORY_REDACT: '1', ELECTRON_RUN_AS_NODE: '1' };
}

function stop(child: ChildProcessWithoutNullStreams): void {

    if (child.exitCode === null) {
        child.kill('SIGKILL');
    }
}

async function exchange(child: ChildProcessWithoutNullStreams, params: object, signal: AbortSignal): Promise<unknown> {

    const init = {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agent-workbench', version: '1' }
    };
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: init }) + '\n');

    let id = 1;
    let buffer = '';
    let bytes = 0;
    let result: unknown;

    for await (const chunk of child.stdout.setEncoding('utf8')) {
        signal.throwIfAborted();
        bytes += Buffer.byteLength(chunk);

        if (bytes > 512 * 1024) {
            throw new Problem(413, '记忆插件返回的内容过大。');
        }

        buffer += chunk;
        const end = buffer.indexOf('\n');

        if (end < 0) {
            continue;
        }

        if (buffer.slice(end + 1).trim()) {
            throw new Problem(502, '记忆插件返回了额外数据。');
        }

        const reply = response.parse(JSON.parse(buffer.slice(0, end)));

        if (reply.id !== id) {
            throw new Problem(502, '记忆插件返回了错误的请求编号。');
        }

        if (id === 2) {
            result = reply.result;
            break;
        }

        z.object({ protocolVersion: z.literal('2024-11-05') }).parse(reply.result);
        buffer = '';
        id = 2;
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n');
    }

    return result;
}

async function runMemory(root: string, params: object, signal: AbortSignal): Promise<unknown> {

    const child = spawn(process.execPath, [join(root, entry)], {
        cwd: root, env: memoryEnvironment(), windowsHide: true, stdio: 'pipe'
    });
    const closed = Promise.withResolvers<void>();
    const terminate = stop.bind(null, child);
    child.once('close', closed.resolve.bind(undefined, undefined));
    child.once('error', terminate);
    child.stdin.once('error', terminate);
    child.stderr.resume();
    const cancellation = addAbortListener(signal, terminate);
    let result;

    try {
        result = await exchange(child, params, signal);
    } finally {
        cancellation[Symbol.dispose]();
        terminate();
        await closed.promise;
    }

    return result;
}

export class MemoryBridge {
    public constructor(private readonly root: string) {

    }

    public async invoke(action: string, data: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string }> {

        const cancellation = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
        let text: string;

        try {
            cancellation.throwIfAborted();
            const params = memoryCall(action, data);
            const result = await runMemory(installedRoot(this.root), params, cancellation);
            cancellation.throwIfAborted();
            text = formatMemory(action, result);
        } catch (error) {
            if (signal.aborted) {
                throw new Problem(409, '记忆操作已取消。');
            }

            if (cancellation.aborted) {
                throw new Problem(504, '记忆操作超时。');
            }

            if (error instanceof Problem) {
                throw error;
            }

            throw new Problem(502, '无法读取记忆插件响应，请检查安装目录和版本。');
        }

        return { text };
    }
}
