import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createWorkbenchServer } from './http.js';
import { publishBridge } from './discovery.js';

const installRoot = resolve(import.meta.dirname, '../..');
const savedRoot = resolve(installRoot, process.env.AGENT_WORKBENCH_SAVED ?? 'Saved');
const webRoot = resolve(installRoot, 'dist/web');
const bTray = process.argv.includes('--tray');
let token = '';

if (bTray) {
    token = randomBytes(32).toString('hex');
}

const bRestartable =    bTray
                    &&  process.argv.includes('--restartable');
const server = createWorkbenchServer(savedRoot, webRoot, token, bRestartable ? restartService : undefined);
let bStopping = false;

function restartService(): void {

    if (!bStopping) {
        // 只有能识别此退出码的托盘才传入 --restartable。正常停止仍然退出托盘。
        process.exitCode = 75;
        shutdown();
    }
}

function shutdown(): void {

    if (bStopping) {
        return;
    }

    server.close();
    server.closeAllConnections();

    if (bTray) {
        process.stdin.destroy();
    }

    bStopping = true;
}

function handleTrayCommand(line: string): void {

    if (line.trim() === 'stop') {
        shutdown();
    }
}

server.listen(Number(process.env.PORT ?? '0'), '127.0.0.1');
await once(server, 'listening');
const address = server.address();

if (address === null || typeof address === 'string') {
    throw new Error('本地工作台监听失败。');
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

if (bTray) {
    try {
        const cleanup = publishBridge(installRoot, address.port, token);
        server.once('close', cleanup);
    } catch {
        console.warn('无法安全发布插件连接信息，网页工作台仍可使用。');
    }

    const commands = createInterface({ input: process.stdin, terminal: false });
    commands.on('line', handleTrayCommand);
    commands.once('close', shutdown);
}

console.log(`http://127.0.0.1:${address.port}/`);
