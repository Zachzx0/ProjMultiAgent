import { randomUUID } from 'node:crypto';
import type { LiveOutput } from '@workbench/contracts';
import type { Cursor, Update } from '../shared/protocol';
import { BridgeError, type Service } from './service';

type Listener = () => void;

async function readEvents(response: Response, receive: (kind: string, text: string) => void): Promise<void> {

    if (!response.ok) {
        throw new BridgeError('bridgeOffline');
    }

    if (!response.body) {
        throw new BridgeError('bridgeOffline');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';

    try {
        for (;;) {
            const chunk = await reader.read();

            if (chunk.done) {
                break;
            }

            pending += decoder.decode(chunk.value, { stream: true });
            const blocks = pending.split('\n\n');
            pending = blocks.pop() ?? '';

            for (const block of blocks) {
                const pair = /^event: (\w+)\ndata: (.+)$/s.exec(block);

                if (pair) {
                    receive(pair[1], pair[2]);
                }
            }
        }
    } finally {
        await reader.cancel();
    }
}

// The Desktop transport may buffer a response. Keep the two live streams on the Host
// and wake clients with the newest preview instead of buffering every output fragment.
export class Feed {
    private readonly lifetime = new AbortController();

    private readonly listeners = new Set<Listener>();

    private readonly epoch = randomUUID();

    private revision = 0;

    private preview = 0;

    private output?: LiveOutput;

    private stream?: AbortController;

    private idle?: NodeJS.Timeout;

    private bFailed = false;

    private bReady = false;

    public constructor(
        private readonly service: Service,
        private readonly id: string,
        private readonly release: Listener
    ) {

        void this.connect();
    }

    public async next(cursor: Cursor, signal: AbortSignal): Promise<Update> {

        clearTimeout(this.idle);
        const waiting = !this.bReady || this.matches(cursor);

        if (waiting && !this.bFailed) {
            const gate = Promise.withResolvers<void>();
            const wake = gate.resolve.bind(null, undefined);
            const timeout = setTimeout(wake, 12000);

            try {
                this.listeners.add(wake);
                signal.addEventListener('abort', wake, { once: true });
                signal.throwIfAborted();
                await gate.promise;
            } finally {
                signal.removeEventListener('abort', wake);
                this.listeners.delete(wake);
                clearTimeout(timeout);
                this.deferClose();
            }
        } else {
            this.deferClose();
        }

        signal.throwIfAborted();

        if (this.bFailed || !this.bReady) {
            throw new BridgeError('bridgeOffline');
        }

        const result: Update = { epoch: this.epoch, revision: this.revision, preview: this.preview };

        if (cursor.epoch !== this.epoch || cursor.preview !== this.preview) {
            result.output = this.output;
        }

        return result;
    }

    public close(): void {

        if (this.lifetime.signal.aborted) {
            return;
        }

        clearTimeout(this.idle);
        this.bFailed = true;
        this.lifetime.abort();
        this.release();
        this.notify();
    }

    private matches(cursor: Cursor): boolean {

        return cursor.epoch === this.epoch && cursor.revision === this.revision && cursor.preview === this.preview;
    }

    private deferClose(): void {

        if (!this.lifetime.signal.aborted) {
            if (this.listeners.size === 0) {
                clearTimeout(this.idle);
                this.idle = setTimeout(this.close.bind(this), 5000);
                this.idle.unref();
            }
        }
    }

    private notify(): void {

        for (const listener of this.listeners) {
            listener();
        }
    }

    private async connect(): Promise<void> {

        try {
            const response = await this.service.call('/api/events', 'GET', this.lifetime.signal);
            await readEvents(response, this.changed.bind(this));
        } catch {
            // The next request discovers a fresh address and credential after a service restart.
        } finally {
            this.close();
        }
    }

    private changed(kind: string, text: string): void {

        this.bReady = true;
        this.revision += 1;
        this.notify();

        if (this.id) {
            let bRefresh = kind === 'ready';

            if (kind === 'change') {
                bRefresh = JSON.parse(text).id === this.id;
            }

            if (bRefresh) {
                if (this.stream) {
                    this.stream.abort();
                }

                this.stream = new AbortController();
                void this.readOutput(this.stream.signal);
            }
        }
    }

    private async readOutput(signal: AbortSignal): Promise<void> {

        const signals = AbortSignal.any([this.lifetime.signal, signal]);

        try {
            const response = await this.service.call('/api/tasks/' + this.id + '/stream', 'GET', signals);

            if (response.status === 204) {
                if (!signals.aborted) {
                    this.output = { sequence: -1, entries: [] };
                    this.preview += 1;
                    this.notify();
                }
            } else {
                await readEvents(response, this.receive.bind(this, signals));
            }
        } catch {
            if (!signals.aborted) {
                this.close();
            }
        }
    }

    private receive(signal: AbortSignal, kind: string, text: string): void {

        if (signal.aborted) {
            return;
        }

        if (kind === 'output') {
            this.output = JSON.parse(text);
            this.preview += 1;
            this.notify();
        }
    }
}
