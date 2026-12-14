import { idleReminderMinutes } from '../../shared/contracts.js';
import { ChangeFeed } from '../events.js';

export interface ModelActivity {
    taskId?: string;

    onActivity?: () => void;

    onReminder?: (minutes: number) => void;
}

export class SilenceWatch {
    private readonly feed = ChangeFeed.requests.getStore();

    private readonly call = Symbol();

    private lastActivity = Date.now();

    private minutes = 0;

    private timer?: NodeJS.Timeout;

    public constructor(private readonly name: string, private readonly monitoring: ModelActivity) {

        this.schedule(idleReminderMinutes[0] * 60000);
    }

    public activity(): void {

        this.lastActivity = Date.now();

        if (this.minutes > 0) {
            this.update(0);
            this.schedule(idleReminderMinutes[0] * 60000);
        }

        if (this.monitoring.onActivity) {
            this.monitoring.onActivity();
        }
    }

    private schedule(delay: number): void {

        clearTimeout(this.timer);
        this.timer = setTimeout(this.check.bind(this), delay);
        this.timer.unref();
    }

    private check(): void {

        // 输出密集时不必逐块重建计时器。机器休眠后只提示已达到的最高一档。
        const elapsed = Math.max(0, Date.now() - this.lastActivity);
        let minutes = 0;

        for (const threshold of idleReminderMinutes) {
            const remaining = threshold * 60000 - elapsed;

            if (remaining > 0) {
                this.schedule(remaining);
                break;
            }

            minutes = threshold;
        }

        this.update(minutes);
    }

    private update(minutes: number): void {

        if (this.minutes !== minutes) {
            this.minutes = minutes;

            if (this.feed) {
                this.feed.updateReminder(this.call, { taskId: this.monitoring.taskId ?? '', name: this.name, minutes });
            }

            if (this.monitoring.onReminder) {
                this.monitoring.onReminder(minutes);
            }
        }
    }

    public [Symbol.dispose](): void {

        clearTimeout(this.timer);
        this.update(0);
    }
}
