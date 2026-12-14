import type { LiveOutput } from '@workbench/contracts';
import { ROUTE, type Command, type Cursor, type Links, type Location, type Update } from '../shared/protocol';

export interface WorkbenchProps {
    sessionId: string;

    t: (key: string) => string;

    api: WorkbenchClient;
}

export interface LaunchOptions {
    directory: string;

    bBuild: boolean;

    bTest: boolean;

    profileRevision?: string;

    repairLimit?: number;
}

type Notify = () => void;

type Preview = (output: LiveOutput) => void;

type Offline = (message: string) => void;

type Translator = (key: string) => string;

interface Failure {
    message?: string;

    code?: string;
}

export class RequestError extends Error {
    public constructor(message: string, public readonly status: number) {

        super(message);
    }
}

export class WorkbenchClient {
    private readonly lifetime = new AbortController();

    private readonly selections = new Set<Notify>();

    public constructor(private readonly t: Translator) {

    }

    public async send<T>(command: Command, signal?: AbortSignal): Promise<T> {

        const signals = [this.lifetime.signal];

        if (signal) {
            signals.push(signal);
        }

        let response: Response;

        try {
            response = await fetch(ROUTE.slice(1), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(command),
                signal: AbortSignal.any(signals)
            });
        } catch {
            throw new RequestError(this.t('bridgeUnavailable'), 503);
        }

        if (!response.ok) {
            let failure: Failure = {};

            try {
                failure = await response.json();
            } catch {
                // The plugin may have been unloaded before a request reached its route.
            }

            let message = failure.message || this.t('bridgeUnavailable');

            if (failure.code) {
                message = this.t(failure.code);
            }

            throw new RequestError(message, response.status);
        }

        return response.json();
    }

    public request<T>(path: string, method = 'GET', data?: object): Promise<T> {

        return this.send<T>({ action: 'request', method, path, data });
    }

    public async start(): Promise<void> {

        await this.send({ action: 'start' });
    }

    public async restart(): Promise<void> {

        await this.send({ action: 'restart', data: { confirmed: true } });
    }

    public location(): Promise<Location> {

        return this.send({ action: 'location' });
    }

    public async configure(root: string): Promise<void> {

        await this.send({ action: 'configure', path: root });
    }

    public links(sessionId: string): Promise<Links> {

        return this.send({ action: 'links', sessionId });
    }

    public async select(sessionId: string, taskId: string): Promise<void> {

        await this.send({ action: 'select', sessionId, taskId });

        for (const listener of this.selections) {
            listener();
        }
    }

    public onSelect(listener: Notify): Notify {

        this.selections.add(listener);
        return this.selections.delete.bind(this.selections, listener);
    }

    public watch(taskId: string, change: Notify, output: Preview, offline: Offline): Notify {

        const watch = new Watch(this, taskId, change, output, offline);
        void watch.next();
        return watch.stop.bind(watch);
    }

    public dispose(): void {

        this.lifetime.abort();
        this.selections.clear();
    }

    public get disposed(): boolean {

        return this.lifetime.signal.aborted;
    }
}

// A request waits for the Host's next stream change. Commands are never replayed on reconnect.
class Watch {
    private readonly controller = new AbortController();

    private cursor: Cursor = { epoch: '', revision: 0, preview: 0 };

    private timer?: number;

    private bOffline = false;

    public constructor(
        private readonly api: WorkbenchClient,
        private readonly taskId: string,
        private readonly change: Notify,
        private readonly output: Preview,
        private readonly offline: Offline
    ) {

    }

    public async next(): Promise<void> {

        const { signal } = this.controller;
        let delay = 0;

        try {
            const data = await this.api.send<Update>({ action: 'watch', taskId: this.taskId, cursor: this.cursor }, signal);

            if (!signal.aborted) {
                this.update(data);
            }
        } catch (error) {
            delay = 2500;

            if (!signal.aborted) {
                if (!this.bOffline) {
                    this.bOffline = true;
                    this.offline(error instanceof Error ? error.message : String(error));
                }
            }
        }

        if (!signal.aborted && !this.api.disposed) {
            this.timer = window.setTimeout(this.next.bind(this), delay);
        }
    }

    public stop(): void {

        this.controller.abort();
        window.clearTimeout(this.timer);
    }

    private update(data: Update): void {

        const previous = this.cursor;
        const { epoch, revision, preview } = data;
        this.cursor = { epoch, revision, preview };

        const bUpdated = previous.epoch !== epoch || previous.revision !== revision;

        if (this.bOffline || bUpdated) {
            this.bOffline = false;
            this.change();
        }

        if (data.output) {
            this.output(data.output);
        }
    }
}
