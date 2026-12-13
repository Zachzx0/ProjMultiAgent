import type { DraftInput, TaskSnapshot } from '../shared/contracts';

// 每个编辑器只写自己的副本，避免多个标签页同时改写同一个键。
export class EditRecovery {
    private readonly prefix: string;

    private readonly key: string;

    private restoredKey = '';

    private restoredValue = '';

    private savedValue = '';

    public constructor(task: TaskSnapshot) {

        this.prefix = 'workbench:edit:' + task.id + ':' + task.sequence + ':';
        this.key = this.prefix + crypto.randomUUID();
    }

    public restore(task: TaskSnapshot): DraftInput {

        let form: DraftInput = { title: task.title, content: task.content };
        let latest = 0;

        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index) ?? '';

            if (!key.startsWith(this.prefix)) {
                continue;
            }

            const value = localStorage.getItem(key) ?? '';

            try {
                const record = JSON.parse(value);

                if (!Number.isSafeInteger(record.updatedAt)) {
                    continue;
                }

                if (record.updatedAt <= latest) {
                    continue;
                }

                if (typeof record.title !== 'string') {
                    continue;
                }

                if (typeof record.content !== 'string') {
                    continue;
                }

                latest = record.updatedAt;
                form = { title: record.title, content: record.content };
                this.restoredKey = key;
                this.restoredValue = value;
            } catch {
                // 忽略单条损坏的副本，继续查找同版本的其他副本。
            }
        }

        this.savedValue = JSON.stringify(form);

        return form;
    }

    public save(input: DraftInput): void {

        const form = { title: input.title, content: input.content };
        const value = JSON.stringify(form);

        let bNeeded = value !== this.savedValue;

        // 另一个标签页可能已接管并清理了原副本。
        if (!bNeeded) {
            if (this.restoredKey) {
                bNeeded = localStorage.getItem(this.restoredKey) !== this.restoredValue;
            } else {
                bNeeded = localStorage.getItem(this.key) === null;
            }
        }

        if (bNeeded) {
            localStorage.setItem(this.key, JSON.stringify({ ...form, updatedAt: Date.now() }));
            this.savedValue = value;
            this.dropRestored();
        }
    }

    private dropRestored(): void {

        if (this.restoredKey) {
            if (localStorage.getItem(this.restoredKey) === this.restoredValue) {
                localStorage.removeItem(this.restoredKey);
            }

            this.restoredKey = '';
        }
    }

    public clear(): void {

        localStorage.removeItem(this.key);
        this.dropRestored();
        this.savedValue = '';
    }
}
