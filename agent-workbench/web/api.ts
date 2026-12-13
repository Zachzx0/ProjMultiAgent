import type { DraftInput, Settings, TaskSnapshot, TaskSummary } from '../shared/contracts';
import type { CliChoice } from '../shared/cli';

export async function request<T>(url: string, options: RequestInit): Promise<T> {

    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.message ?? '操作未完成，请稍后重试');
    }

    return data;
}

function submit<T>(url: string, method: string, data: object): Promise<T> {

    return request<T>(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
}

export function loadTasks(): Promise<TaskSummary[]> {

    return request('/api/tasks', { cache: 'no-store' });
}

export function loadTask(id: string): Promise<TaskSnapshot> {

    return request('/api/tasks/' + encodeURIComponent(id), { cache: 'no-store' });
}

export function saveDraft(task: TaskSnapshot, input: DraftInput, choices: CliChoice[]): Promise<TaskSnapshot> {

    let result: Promise<TaskSnapshot>;

    if (task.id === '') {
        result = submit('/api/tasks', 'POST', { ...input, choices });
    } else {
        result = submit('/api/tasks/' + task.id, 'PUT', { ...input, expectedSequence: task.sequence });
    }

    return result;
}

export function recordNote(task: TaskSnapshot, text: string): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/notes', 'POST', { text, expectedSequence: task.sequence });
}

export function loadSettings(): Promise<Settings> {

    return request('/api/settings', { cache: 'no-store' });
}

export function saveSettings(settings: Settings, expectedSettings: Settings): Promise<Settings> {

    return submit('/api/settings', 'PUT', { ...settings, expectedSettings });
}

export function errorText(reason: unknown): string {

    let message = '无法连接本地服务，请检查系统托盘。';

    if (reason instanceof Error) {

        if (!(reason instanceof TypeError)) {
            message = reason.message;
        }
    }

    return message;
}

export function formatTime(iso: string): string {

    const now = new Date();
    const date = new Date(iso);
    let label = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

    if (date.toDateString() !== now.toDateString()) {

        let day = (date.getMonth() + 1) + '月' + date.getDate() + '日';

        if (now.getFullYear() !== date.getFullYear()) {
            day = date.getFullYear() + '年' + day;
        }

        label = day + ' ' + label;
    }

    return label;
}
