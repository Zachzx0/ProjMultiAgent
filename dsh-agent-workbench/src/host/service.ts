import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const prefix = '/bridge/v1';
const restartPath = '/api/service/restart';
const apiPath = /^\/api\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+){0,2}$/;

interface Discovery {
    version: number;

    port: number;

    token: string;
}

export class BridgeError extends Error {
    public constructor(public readonly code: string, public readonly status = 503) {

        super(code);
    }
}

export function validateRoot(root: string): string {

    if (!isAbsolute(root) || /^[\\/]{2}/.test(root)) {
        throw new BridgeError('bridgeDirectory', 400);
    }

    const folder = realpathSync(root);

    for (const file of ['AgentWorkbench.exe', 'dist/server/main.js', 'package.json']) {
        if (!lstatSync(join(folder, file)).isFile()) {
            throw new BridgeError('bridgeDirectory', 400);
        }
    }

    const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

    if (manifest.name !== 'agent-workbench') {
        throw new BridgeError('bridgeDirectory', 400);
    }

    return folder;
}

function readDescriptor(root: string): Discovery {

    const parent = process.env.LOCALAPPDATA;

    if (!parent) {
        throw new BridgeError('bridgeUnavailable');
    }

    const hash = createHash('sha256').update(resolve(root).toUpperCase()).digest('hex').slice(0, 24);
    const home = join(parent, 'AgentWorkbench');
    const instance = join(home, hash);
    const path = join(instance, 'bridge.json');

    for (const dir of [home, instance]) {
        if (!lstatSync(dir).isDirectory()) {
            throw new BridgeError('bridgeOffline');
        }
    }

    const file = lstatSync(path);

    if (!file.isFile()) {
        throw new BridgeError('bridgeOffline');
    }

    if (file.nlink !== 1) {
        throw new BridgeError('bridgeOffline');
    }

    if (file.size > 2048) {
        throw new BridgeError('bridgeOffline');
    }

    const item: Discovery = JSON.parse(readFileSync(path, 'utf8'));

    if (item.version !== 1) {
        throw new BridgeError('bridgeVersion');
    }

    if (!Number.isInteger(item.port) || item.port < 1 || item.port > 65535) {
        throw new BridgeError('bridgeOffline');
    }

    if (typeof item.token !== 'string' || !/^[0-9a-f]{64}$/.test(item.token)) {
        throw new BridgeError('bridgeOffline');
    }

    return item;
}

function descriptor(root: string): Discovery {

    try {
        return readDescriptor(root);
    } catch (error) {
        if (error instanceof BridgeError) {
            throw error;
        }

        throw new BridgeError('bridgeOffline');
    }
}

// Only a user action may launch a previously configured installation. No shell or caller-supplied arguments.
async function launch(root: string): Promise<void> {

    const folder = validateRoot(root);
    const child = spawn(join(folder, 'AgentWorkbench.exe'), ['--no-browser'], {
        cwd: folder, detached: true, stdio: 'ignore', windowsHide: true
    });

    await once(child, 'spawn');
    child.unref();
}

export class Service {
    private bChangingService = false;

    public constructor(private readonly root: string) {

    }

    public async call(path: string, method: string, signal: AbortSignal, data?: object): Promise<Response> {

        if (!apiPath.test(path)) {
            throw new BridgeError('bridgeInvalid', 400);
        }

        if (!['GET', 'POST', 'PUT'].includes(method)) {
            throw new BridgeError('bridgeInvalid', 400);
        }

        if (path === restartPath) {
            throw new BridgeError('bridgeInvalid', 400);
        }

        return this.send(descriptor(this.root), path, method, signal, data);
    }

    public async ensureRunning(signal: AbortSignal, bRestart: boolean): Promise<void> {

        if (this.bChangingService) {
            throw new BridgeError('bridgeBusy', 409);
        }

        this.bChangingService = true;

        try {
            signal.throwIfAborted();

            if (bRestart) {
                const current = descriptor(this.root);
                await this.requestRestart(current, signal);
                await this.waitUntilReady(signal, current.token);
            } else if (!await this.isReady(signal)) {
                signal.throwIfAborted();

                try {
                    await launch(this.root);
                } catch {
                    throw new BridgeError('bridgeDirectory');
                }

                await this.waitUntilReady(signal);
            }
        } finally {
            this.bChangingService = false;
        }
    }

    private async send(
        target: Discovery, path: string, method: string, signal: AbortSignal, data?: object
    ): Promise<Response> {

        let response: Response;

        try {
            const { port, token } = target;
            const url = 'http://127.0.0.1:' + port + prefix + path;
            const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
            const body = method === 'GET' ? undefined : JSON.stringify(data);
            response = await fetch(url, { method, body, headers, signal, redirect: 'error' });

            if (response.status === 401) {
                if (response.body) {
                    await response.body.cancel();
                }

                throw new BridgeError('bridgeOffline');
            }
        } catch (error) {
            if (error instanceof BridgeError) {
                throw error;
            }

            throw new BridgeError('bridgeOffline');
        }

        return response;
    }

    private async requestRestart(target: Discovery, signal: AbortSignal): Promise<void> {

        const bounded = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        const response = await this.send(target, restartPath, 'POST', bounded, { confirmed: true });

        if (response.status !== 202) {
            if (response.body) {
                await response.body.cancel();
            }

            if (response.status === 409) {
                throw new BridgeError('bridgeBusy', 409);
            }

            if (    response.status === 404
                ||  response.status === 501) {
                throw new BridgeError('bridgeRestartUnsupported', 409);
            }

            throw new BridgeError('bridgeRestartFailed');
        }

        try {
            const result = await response.json();

            if (result.restarting !== true) {
                throw new BridgeError('bridgeRestartFailed');
            }
        } catch {
            throw new BridgeError('bridgeRestartFailed');
        }
    }

    private async isReady(signal: AbortSignal, previousToken = ''): Promise<boolean> {

        let bReady = false;

        try {
            const target = descriptor(this.root);

            if (target.token !== previousToken) {
                const bounded = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
                const response = await this.send(target, '/api/health', 'GET', bounded);

                if (response.ok) {
                    const health = await response.json();
                    bReady = health.version === 1;
                } else if (response.body) {
                    await response.body.cancel();
                }
            }
        } catch (error) {
            if (error instanceof BridgeError) {
                if (error.code !== 'bridgeOffline') {
                    throw error;
                }
            }
        }

        return bReady;
    }

    private async waitUntilReady(signal: AbortSignal, previousToken = ''): Promise<void> {

        const deadline = Date.now() + 32000;
        let bReady = false;

        while (Date.now() < deadline) {
            signal.throwIfAborted();

            bReady = await this.isReady(signal, previousToken);

            if (bReady) {
                break;
            }

            await wait(350, undefined, { signal });
        }

        if (!bReady) {
            if (previousToken) {
                throw new BridgeError('bridgeRestartFailed');
            }

            throw new BridgeError('bridgeOffline');
        }
    }
}
