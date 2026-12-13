import { autosaveDraft, loadTask, loadTasks, type DraftForm } from './api';
import type { TaskSnapshot } from '../shared/contracts';

const prefix = 'workbench:pending:';

export interface DraftBackup {
    id: string;

    sequence: number;

    form: DraftForm;

    inFlight?: DraftForm;
}

interface PendingDraft extends DraftBackup {
    key: string;
}

export function backupDraft(id: string, sequence: number, form: DraftForm, inFlight?: DraftForm): void {

    // 关页时异步请求可能来不及取得回执，尤其是大表单或上一次写入还未结束时。
    try {
        const record: DraftBackup = { id, sequence, form, inFlight };
        localStorage.setItem(prefix + crypto.randomUUID(), JSON.stringify(record));
    } catch {
        // 浏览器禁用本地存储或空间已满时，仍让编辑器尝试正常的后台保存。
    }
}

function pendingDrafts(): PendingDraft[] {

    const pending: PendingDraft[] = [];

    try {
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index) ?? '';

            if (!key.startsWith(prefix)) {
                continue;
            }

            try {
                const data: DraftBackup = JSON.parse(localStorage.getItem(key) ?? '');

                if (typeof data.form.title === 'string') {
                    pending.push({ ...data, key });
                }
            } catch {
                // 保留无法解析的记录，不影响其他草稿的恢复。
            }
        }
    } catch {
        // 浏览器可能禁止使用 localStorage。
    }

    return pending;
}

function sameForm(task: TaskSnapshot, form: DraftForm): boolean {

    let bSame = task.content === form.content;

    if (bSame) {
        const title = task.status === 'draft' ? form.title : form.title.trim();
        bSame = task.title === title;
    }

    if (bSame) {
        bSame = JSON.stringify(task.choices ?? []) === JSON.stringify(form.choices);
    }

    return bSame;
}

function canRestore(task: TaskSnapshot, draft: PendingDraft): boolean {

    let bSafe = false;

    if (task.status === 'draft') {
        if (task.sequence === draft.sequence) {
            bSafe = true;
        } else if (task.sequence === draft.sequence + 1) {
            if (draft.inFlight) {
                bSafe = sameForm(task, draft.inFlight);
            }
        }
    }

    return bSafe;
}

async function recover(draft: PendingDraft): Promise<boolean> {

    const tasks = await loadTasks();
    let bExists = false;

    for (const task of tasks) {
        if (task.id === draft.id) {
            bExists = true;
            break;
        }
    }

    let bRecovered = false;

    if (bExists) {
        const task = await loadTask(draft.id);

        if (sameForm(task, draft.form)) {
            bRecovered = true;
        } else if (canRestore(task, draft)) {
            await autosaveDraft(draft.id, draft.form, task.sequence);
            bRecovered = true;
        }
    } else if (draft.sequence === 0) {
        await autosaveDraft(draft.id, draft.form, 0);
        bRecovered = true;
    }

    return bRecovered;
}

export async function recoverDrafts(): Promise<PendingDraft[]> {

    const remaining: PendingDraft[] = [];

    for (const draft of pendingDrafts()) {
        try {
            if (await recover(draft)) {
                localStorage.removeItem(draft.key);
            } else {
                remaining.push(draft);
            }
        } catch {
            remaining.push(draft);
        }
    }

    return remaining;
}

export async function saveSeparateDraft(draft: PendingDraft): Promise<TaskSnapshot> {

    const task = await autosaveDraft(draft.key.slice(prefix.length), draft.form, 0);
    localStorage.removeItem(draft.key);

    return task;
}
