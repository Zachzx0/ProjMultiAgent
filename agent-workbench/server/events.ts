import type { ServerResponse } from 'node:http';
import type { TaskSummary } from '../shared/contracts.js';

function writeEvent(response: ServerResponse, data: string): void {

    // Slow readers reconnect and load a fresh snapshot on ready.
    if (!response.write(data)) {
        response.destroy();
    }
}

export class ChangeFeed {
    private readonly clients = new Set<ServerResponse>();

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
