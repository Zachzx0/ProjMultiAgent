import type { DraftInput, ReviewModes, Settings, TaskSnapshot, TaskSummary } from '../shared/contracts';
import type { CliChoice } from '../shared/cli';
import type { ProfileInfo, ProjectProfile, ProjectRecommendation } from '../shared/project';

export interface DraftForm extends DraftInput {
    choices: CliChoice[];
}

export interface LaunchOptions extends ReviewModes {
    directory: string;

    bBuild: boolean;

    bTest: boolean;

    profileRevision?: string;

    repairLimit?: number;
}

export function loadProfile(directory: string): Promise<ProfileInfo> {

    return submit('/api/project/profile', 'POST', { directory });
}

export function saveProfile(directory: string, profile: ProjectProfile, expectedRevision: string): Promise<ProfileInfo> {

    return submit('/api/project/save', 'POST', { directory, profile, expectedRevision, confirmed: true });
}

export function analyzeProfile(directory: string, author: CliChoice): Promise<ProjectRecommendation> {

    return submit('/api/project/analyze', 'POST', { directory, choices: [author], confirmed: true });
}

export async function request<T>(url: string, options: RequestInit): Promise<T> {

    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.message ?? '操作未完成，请稍后重试');
    }

    return data;
}

function submit<T>(url: string, method: string, data: object, bKeepAlive = false): Promise<T> {

    const body = JSON.stringify(data);

    // 超过浏览器保活请求的字节限额时仍可正常保存大型表单。
    if (bKeepAlive) {
        bKeepAlive = new Blob([body]).size <= 65536;
    }

    return request<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body, keepalive: bKeepAlive });
}

export function loadTasks(): Promise<TaskSummary[]> {

    return request('/api/tasks', { cache: 'no-store' });
}

export function loadTask(id: string): Promise<TaskSnapshot> {

    return request('/api/tasks/' + encodeURIComponent(id), { cache: 'no-store' });
}

export function autosaveDraft(draftId: string, input: DraftForm, expectedSequence: number): Promise<TaskSnapshot> {

    return submit('/api/drafts/' + encodeURIComponent(draftId), 'PUT', { ...input, expectedSequence }, true);
}

export function saveDraft(draftId: string, input: DraftForm, expectedSequence: number,
    bNew: boolean, options?: LaunchOptions): Promise<TaskSnapshot> {

    let result: Promise<TaskSnapshot>;
    const { title, content, choices } = input;

    if (options !== undefined) {
        result = submit('/api/tasks', 'POST', {
            title, content, choices, draftId, expectedSequence, bExecute: true, ...options
        });
    } else if (bNew) {
        result = submit('/api/tasks', 'POST', { title, content, choices, draftId, expectedSequence }, true);
    } else {
        result = submit('/api/tasks/' + encodeURIComponent(draftId), 'PUT', { title, content, expectedSequence }, true);
    }

    return result;
}

export async function executionEnabled(): Promise<boolean> {

    const response = await fetch('/api/execution', { cache: 'no-store' });
    let bEnabled = false;

    if (response.ok) {
        const data = await response.json();

        if (data.workflowVersion === 2) {
            bEnabled = data.bEnabled === true;
        }
    }

    return bEnabled;
}

export function chooseDirectory(): Promise<{ directory: string }> {

    return submit('/api/directory', 'POST', {});
}

export function executeTask(task: TaskSnapshot, action: string, options?: LaunchOptions, feedback?: string): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/execute', 'POST', {
        expectedSequence: task.sequence, action, ...options, feedback
    });
}

export function instruct(task: TaskSnapshot, text: string): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/instruct', 'POST', { text, expectedSequence: task.sequence });
}

export function contactAgent(task: TaskSnapshot, member: number, action: string, text?: string,
    choice?: CliChoice): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/agents', 'POST', {
        expectedSequence: task.sequence, member, action, text, choice, confirmed: true
    });
}

export function changeAgentRole(task: TaskSnapshot, member: number, bExecutor: boolean): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/agents', 'POST', {
        expectedSequence: task.sequence, action: 'role', member, bExecutor, confirmed: true
    });
}

export function gitAction<T>(task: TaskSnapshot, action: string, message: string): Promise<T> {

    return submit('/api/tasks/' + task.id + '/git', 'POST', {
        expectedSequence: task.sequence, action, message, confirmed: true
    });
}

export function recordNote(task: TaskSnapshot, text: string): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/notes', 'POST', { text, expectedSequence: task.sequence });
}

export function interruptTask(task: TaskSnapshot): Promise<TaskSnapshot> {

    return submit('/api/tasks/' + task.id + '/interrupt', 'POST', { expectedSequence: task.sequence, confirmed: true });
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
