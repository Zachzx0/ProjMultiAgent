import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';
import type { ModelReminder, TaskSummary } from '../shared/contracts.js';

export type EventListener = (event: string, data: unknown) => void;

export class EventChannel {
    private readonly listeners = new Set<EventListener>();

    public listen(listener: EventListener): () => void {

        const subscription = listener.bind(undefined);
        this.listeners.add(subscription);

        return this.listeners.delete.bind(this.listeners, subscription);
    }

    public publish(event: string, data: unknown): void {

        for (const listener of [...this.listeners]) {
            try {
                listener(event, structuredClone(data));
            } catch {
                // 面板可能已卸载，订阅异常不能中断任务落库。
                this.listeners.delete(listener);
            }
        }
    }

    public finish(): void {

        this.publish('end', {});
        this.listeners.clear();
    }
}

function writeEvent(response: ServerResponse, data: string): void {

    if (!response.write(data)) {
        response.destroy();
    }
}

function sendEvent(response: ServerResponse, event: string, data: unknown): void {

    if (event === 'end') {
        if (!response.headersSent) {
            response.writeHead(204);
        }

        response.end();
    } else {
        if (!response.headersSent) {
            response.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-store, no-transform'
            });
        }

        writeEvent(response, 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    }
}

export function streamEvents(response: ServerResponse, listen: (listener: EventListener) => () => void): void {

    const disconnect = listen(sendEvent.bind(null, response));
    response.once('close', disconnect);

    if (!response.writableEnded) {
        const heartbeat = setInterval(writeEvent, 15000, response, ': ping\n\n');
        heartbeat.unref();
        response.once('close', clearInterval.bind(null, heartbeat));
    }
}

export class ChangeFeed {
    // 同一请求派生的模型调用（含后台任务）只向所属工作台发提醒。
    public static readonly requests = new AsyncLocalStorage<ChangeFeed>();

    private readonly channel = new EventChannel();

    private readonly reminders = new Map<symbol, ModelReminder>();

    public subscribe(response: ServerResponse): void {

        streamEvents(response, this.listen.bind(this));
    }

    public listen(listener: EventListener): () => void {

        listener('ready', {});

        if (this.reminders.size > 0) {
            listener('reminders', structuredClone([...this.reminders.values()]));
        }

        return this.channel.listen(listener);
    }

    public updateReminder(call: symbol, reminder: ModelReminder): void {

        if (reminder.minutes > 0) {
            this.reminders.set(call, reminder);
        } else {
            this.reminders.delete(call);
        }

        this.channel.publish('reminders', [...this.reminders.values()]);
    }

    public taskChanged(task: TaskSummary): void {

        // 等作业构造和登记完成，面板收到变更时就可以立即订阅对应的实时输出。
        const change = { id: task.id, sequence: task.sequence };
        queueMicrotask(this.channel.publish.bind(this.channel, 'change', change));
    }

    public settingsChanged(): void {

        this.channel.publish('settings', {});
    }

    public finish(): void {

        this.channel.finish();
        this.reminders.clear();
    }
}
