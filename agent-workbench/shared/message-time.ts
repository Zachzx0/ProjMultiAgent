import type { OutputEntry } from './contracts.js';

function twoDigits(value: number): string {

    return String(value).padStart(2, '0');
}

function localDate(date: Date): string {

    return [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('-');
}

export function formatMessageTime(iso: string, now = new Date()): string {

    const date = new Date(iso);
    let text = '';

    if (Number.isFinite(date.getTime())) {
        const day = localDate(date);
        const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits).join(':');
        text = day === localDate(now) ? time : day + ' ' + time;
    }

    return text;
}

// 模型计时和脚本日志都使用首次启动时间，刷新与后续输出不会改变时间。
export function liveStart(entry: OutputEntry): string {

    let startedAt = entry.startedAt;

    if (entry.timing) {
        startedAt = entry.timing.startedAt ?? startedAt;
    }

    let iso = '';

    if (startedAt !== undefined) {
        const date = new Date(startedAt);

        if (Number.isFinite(date.getTime())) {
            iso = date.toISOString();
        }
    }

    return iso;
}
