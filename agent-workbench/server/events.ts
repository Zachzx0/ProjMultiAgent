import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';
import type { ModelReminder, TaskSummary } from '../shared/contracts.js';

function writeEvent(response: ServerResponse, data: string): void {

    // Slow readers reconnect and load a fresh snapshot on ready.
    if (!response.write(data)) {
        response.destroy();
    }
}

export class ChangeFeed {
    // 同一请求派生的模型调用（含后台任务）只向所属工作台发提醒。
    public static readonly requests = new AsyncLocalStorage<ChangeFeed>();

    private readonly clients = new Set<ServerResponse>();

    private readonly reminders = new Map<symbol, ModelReminder>();

    public subscribe(response: ServerResponse): void {

        response.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store, no-transform'
        });

        const heartbeat = setInterval(writeEvent, 15000, response, ': ping\n\n');
        heartbeat.unref();

        this.clients.add(response);
        response.once('close', this.disconnect.bind(this, response, heartbeat));
        writeEvent(response, 'event: ready\ndata: {}\n\n');

        if (this.reminders.size > 0) {
            writeEvent(response, this.reminderEvent());
        }
    }

    private reminderEvent(): string {

        return 'event: reminders\ndata: ' + JSON.stringify([...this.reminders.values()]) + '\n\n';
    }

    public updateReminder(call: symbol, reminder: ModelReminder): void {

        if (reminder.minutes > 0) {
            this.reminders.set(call, reminder);
        } else {
            this.reminders.delete(call);
        }

        const event = this.reminderEvent();

        for (const client of this.clients) {
            writeEvent(client, event);
        }
    }

    private disconnect(response: ServerResponse, heartbeat: NodeJS.Timeout): void {

        clearInterval(heartbeat);
        this.clients.delete(response);
    }

    public taskChanged(task: TaskSummary): void {

        const data = JSON.stringify({ id: task.id, sequence: task.sequence });

        for (const client of this.clients) {
            writeEvent(client, `event: change\ndata: ${data}\n\n`);
        }
    }

    public settingsChanged(): void {

        for (const client of this.clients) {
            writeEvent(client, 'event: settings\ndata: {}\n\n');
        }
    }
}
