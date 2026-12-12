import { once } from 'node:events';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createWorkbenchServer } from './http.js';

const installRoot = resolve(import.meta.dirname, '../..');
const savedRoot = resolve(installRoot, process.env.AGENT_WORKBENCH_SAVED ?? 'Saved');
const webRoot = resolve(installRoot, 'dist/web');
const bTray = process.argv.includes('--tray');
const server = createWorkbenchServer(savedRoot, webRoot);
let bStopping = false;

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
    const commands = createInterface({ input: process.stdin, terminal: false });
    commands.on('line', handleTrayCommand);
    commands.once('close', shutdown);
}

console.log(`http://127.0.0.1:${address.port}/`);
