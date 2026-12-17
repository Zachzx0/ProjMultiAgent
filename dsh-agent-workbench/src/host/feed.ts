import { randomUUID } from 'node:crypto';
import type { LiveOutput } from '@workbench/contracts';
import type { WorkbenchRuntime } from '../../../agent-workbench/server/runtime';
import type { Cursor, Update } from '../shared/protocol';

type Listener = () => void;

// One subscription per open task. Desktop may buffer HTTP streams, so only ship the latest snapshot.
export class Feed {
    private readonly epoch = randomUUID();

    private readonly listeners = new Set<Listener>();

    private readonly unsubscribe: Listener;

    private unwatch?: Listener;

    private revision = 0;

    private preview = 0;

    private output?: LiveOutput;

    private idle?: NodeJS.Timeout;

    private bClosed = false;

    public constructor(
        private readonly runtime: WorkbenchRuntime,
        private readonly id: string,
        private readonly release: Listener
    ) {

        this.unsubscribe = runtime.subscribe('/api/events', this.changed.bind(this));
    }

    public async next(cursor: Cursor, signal: AbortSignal): Promise<Update> {

        clearTimeout(this.idle);
        const bMatches = cursor.epoch === this.epoch && cursor.revision === this.revision && cursor.preview === this.preview;

        if (bMatches && !this.bClosed) {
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

        if (this.bClosed) {
            throw new Error('工作台已关闭');
        }

        const result: Update = { epoch: this.epoch, revision: this.revision, preview: this.preview };

        if (cursor.epoch !== this.epoch || cursor.preview !== this.preview) {
            result.output = this.output;
        }

        return result;
    }

    public close(): void {

        if (this.bClosed) {
            return;
        }

        this.bClosed = true;
        clearTimeout(this.idle);
        this.unsubscribe();

        if (this.unwatch) {
            this.unwatch();
        }

        this.release();
        this.notify();
    }

    private deferClose(): void {

        if (!this.bClosed && this.listeners.size === 0) {
            clearTimeout(this.idle);
            this.idle = setTimeout(this.close.bind(this), 5000);
            this.idle.unref();
        }
    }

    private notify(): void {

        for (const listener of this.listeners) {
            listener();
        }
    }

    private changed(kind: string, value: unknown): void {

        let bRefresh = kind === 'ready';

        if (kind === 'change' && value && typeof value === 'object' && 'id' in value) {
            bRefresh = value.id === this.id;
        }

        if (this.id && bRefresh) {
            if (this.unwatch) {
                this.unwatch();
            }

            this.unwatch = this.runtime.subscribe('/api/tasks/' + this.id + '/stream', this.receive.bind(this));
        }

        this.revision += 1;
        this.notify();
    }

    private receive(kind: string, value: unknown): void {

        if (kind === 'output') {
            this.output = value as LiveOutput;
        } else {
            this.output = { sequence: -1, entries: [] };
        }

        this.preview += 1;
        this.notify();
    }
}
