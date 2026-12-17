import type { TaskSummary } from '@workbench/contracts';
import type { WorkbenchClient } from './api';

type Notify = () => void;

interface Item {
    id: string;

    text: string;

    status: string;

    time: number;

    action: { kind: string; onClick: Notify };
}

interface Activity {
    id: string;

    title(): string;

    observe(sessionId: string): SessionItems;
}

export interface ActivityContext {
    sessionPanelActivities: { register(activity: Activity): Notify };

    effect(setup: () => Notify): void;
}

const states = new Map([
    ['running', 'running'], ['preparing', 'running'], ['completed', 'done'],
    ['execution_failed', 'failed'], ['failed', 'failed'], ['interrupted', 'canceled'],
    ['execution_interrupted', 'canceled'], ['awaiting_review', 'attention'], ['ready', 'waiting']
]);

function ignore(): void {

    // The session panel needs task metadata only.
}

class SessionItems {
    private readonly listeners = new Set<Notify>();

    private items: Item[] = [];

    private release?: Notify;

    private unwatch?: Notify;

    private version = 0;

    private selection = 0;

    private retry?: number;

    public constructor(
        private readonly api: WorkbenchClient,
        private readonly sessionId: string,
        private readonly open: Notify,
        private readonly t: (key: string) => string
    ) {

        this.subscribe = this.subscribe.bind(this);
        this.getSnapshot = this.getSnapshot.bind(this);
    }

    public getSnapshot(): Item[] {

        return this.items;
    }

    public subscribe(listener: Notify): Notify {

        this.listeners.add(listener);

        if (this.listeners.size === 1) {
            this.release = this.api.onSelect(this.refresh.bind(this));
            void this.refresh();
        }

        return this.unsubscribe.bind(this, listener);
    }

    private unsubscribe(listener: Notify): void {

        this.listeners.delete(listener);

        if (!this.listeners.size) {
            this.version += 1;
            this.selection += 1;
            window.clearTimeout(this.retry);

            if (this.release) {
                this.release();
            }

            if (this.unwatch) {
                this.unwatch();
                this.unwatch = undefined;
            }
        }
    }

    private async refresh(): Promise<void> {

        window.clearTimeout(this.retry);
        this.version += 1;
        const version = this.version;
        const items: Item[] = [];

        try {
            const { ids } = await this.api.links(this.sessionId);

            if (version === this.version && ids.length > 0) {
                if (!this.unwatch) {
                    this.unwatch = this.api.watch('', this.refresh.bind(this), ignore, this.clear.bind(this));
                }

                const tasks = await this.api.request<TaskSummary[]>('/api/tasks');

                for (const task of tasks) {
                    if (ids.includes(task.id)) {
                        let text = task.title || this.t('wbUnnamed');

                        if (task.status === 'completed') {
                            text += ' · ' + this.t('wbOpenResult');
                        }

                        items.push({
                            id: task.id,
                            text,
                            status: states.get(task.status ?? '') ?? 'inactive',
                            time: Date.parse(task.updatedAt),
                            action: { kind: 'goto', onClick: this.select.bind(this, task.id) }
                        });
                    }
                }
            }
        } catch {
            // Until a link read succeeds, there may be no event stream to notify us of a reconnect.
            if (version === this.version) {
                this.retry = window.setTimeout(this.refresh.bind(this), 5000);
            }
        }

        if (version === this.version) {
            this.publish(items);
        }
    }

    private clear(): void {

        this.version += 1;
        this.publish([]);
    }

    private publish(items: Item[]): void {

        this.items = items;

        for (const listener of this.listeners) {
            listener();
        }
    }

    private async select(id: string): Promise<void> {

        this.selection += 1;
        const request = this.selection;

        try {
            await this.api.select(this.sessionId, id);

            if (request === this.selection) {
                if (!this.api.disposed) {
                    this.open();
                }
            }
        } catch {
            if (request === this.selection) {
                this.version += 1;
                const items: Item[] = [];

                for (const item of this.items) {
                    if (item.id === id) {
                        items.push({ ...item, text: this.t('bridgeSelectError'), status: 'attention' });
                    } else {
                        items.push(item);
                    }
                }

                this.publish(items);
            }
        }
    }
}

export class Activities {
    public constructor(
        private readonly api: WorkbenchClient,
        private readonly t: (key: string) => string,
        private readonly open: (id: string) => void
    ) {

    }

    public mount(ctx: ActivityContext): void {

        const provider = ctx.sessionPanelActivities;
        ctx.effect(provider.register.bind(provider, {
            id: 'local-agent-workbench',
            title: this.t.bind(null, 'bridgeView'),
            observe: this.observe.bind(this)
        }));
    }

    private observe(id: string): SessionItems {

        return new SessionItems(this.api, id, this.open.bind(null, id), this.t);
    }
}
