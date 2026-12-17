import { randomUUID } from 'node:crypto';
import {
    copyFileSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync,
    renameSync, rmSync, writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { CliRegistry } from '../../../agent-workbench/server/cli/registry';
import { Problem } from '../../../agent-workbench/server/problem';
import { WorkbenchStore } from '../../../agent-workbench/server/store';
import { TASK_ID } from '../shared/protocol';

export function dshHome(): string {

    const configured = process.env.DSH_HOME ?? '';
    let root = configured.trim() ? configured : join(homedir(), '.dsh');

    if (/^~(?:[\\/]|$)/.test(root)) {
        root = join(homedir(), root.slice(1));
    }

    return resolve(root);
}

function ordinaryDirectory(path: string): void {

    if (!lstatSync(path).isDirectory()) {
        throw new Problem(400, '导入路径必须是普通目录，不支持链接。');
    }
}

function ordinaryFile(path: string): void {

    const item = lstatSync(path);

    if (!item.isFile() || item.nlink !== 1) {
        throw new Problem(400, '导入文件必须是独立的普通文件。');
    }
}

function copySettings(source: string, staging: string): void {

    const directory = join(source, 'Core');
    ordinaryDirectory(directory);

    for (const name of readdirSync(directory)) {
        if (/^(?:settings|cli-configs|project-[a-f0-9]+)\.json$/.test(name)) {
            const path = join(directory, name);
            ordinaryFile(path);
            JSON.parse(readFileSync(path, 'utf8'));
            copyFileSync(path, join(staging, 'Core', name), constants.COPYFILE_EXCL);
        }
    }
}

async function copyTask(source: string, target: string, id: string): Promise<void> {

    const folder = join(source, id);
    const path = join(folder, 'task.sqlite');
    ordinaryDirectory(folder);
    ordinaryFile(path);

    for (const suffix of ['-journal', '-wal', '-shm']) {
        if (existsSync(path + suffix)) {
            throw new Problem(409, '请先退出旧工作台，确认旧库已完整关闭。');
        }
    }

    const destination = join(target, 'Conversations', id);
    mkdirSync(destination);
    const reader = new DatabaseSync(path, { readOnly: true });

    try {
        await backup(reader, join(destination, 'task.sqlite'));
    } finally {
        reader.close();
    }
}

// Each DSH home owns one writer. The OS releases the SQLite lease even on a crash.
export class Library {
    private readonly root = join(dshHome(), 'data', 'agent-workbench');

    private readonly imported = join(this.root, 'Imported');

    private readonly lock: DatabaseSync;

    public readonly saved: string;

    public readonly legacyRoot: string;

    public constructor() {

        mkdirSync(this.root, { recursive: true });
        ordinaryDirectory(this.root);
        this.lock = new DatabaseSync(join(this.root, 'owner.sqlite'));

        try {
            this.lock.exec('BEGIN EXCLUSIVE');
        } catch {
            this.lock.close();
            throw new Problem(409, '同一个 DSH 数据目录已有工作台在运行。');
        }

        try {
            this.saved = existsSync(this.imported) ? this.imported : join(this.root, 'Saved');
            this.legacyRoot = '';

            if (this.saved === this.imported) {
                ordinaryDirectory(this.imported);
                this.legacyRoot = readFileSync(join(this.saved, 'origin.txt'), 'utf8');
            }
        } catch (error) {
            this.lock.close();
            throw error;
        }
    }

    public close(): void {

        this.lock.close();
    }

    public async importSaved(input: string, signal: AbortSignal): Promise<number> {

        if (!isAbsolute(input) || /^[\\/]{2}/.test(input)) {
            throw new Problem(400, '请指定这台电脑上可信的旧版 Saved 目录。');
        }

        if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(input)) {
            throw new Problem(400, '请使用包含盘符的本地绝对路径。');
        }

        if (existsSync(this.imported) || readdirSync(join(this.saved, 'Conversations')).length > 0) {
            throw new Problem(409, '只能向空工作台导入一次，现有数据未更改。');
        }

        const staging = join(this.root, 'pending-' + randomUUID());
        let count = 0;

        try {
            ordinaryDirectory(input);
            const source = realpathSync.native(input);

            if (resolve(input).toUpperCase() !== source.toUpperCase()) {
                throw new Problem(400, '请选择实际数据目录，请勿通过链接或联接导入。');
            }

            const tasks = join(source, 'Conversations');
            ordinaryDirectory(tasks);
            const store = new WorkbenchStore(staging);
            copySettings(source, staging);
            store.readSettings();
            new CliRegistry(staging).overview();

            for (const id of readdirSync(tasks)) {
                signal.throwIfAborted();

                if (TASK_ID.test(id)) {
                    await copyTask(tasks, staging, id);
                    const task = store.get(id);

                    if (task.status === 'running' || task.status === 'preparing') {
                        throw new Problem(409, '请先在旧版中中断运行中的任务或验证，再导入。');
                    }

                    count += 1;
                }
            }

            if (!count) {
                throw new Problem(400, '没有找到旧版任务。');
            }

            signal.throwIfAborted();
            writeFileSync(join(staging, 'origin.txt'), dirname(source), { flag: 'wx' });
            renameSync(staging, this.imported);
        } catch (error) {
            // Only the fresh, randomly named staging directory is ever removed.
            rmSync(staging, { recursive: true, force: true });

            if (error instanceof Problem) {
                throw error;
            }

            throw new Problem(400, '导入失败，请检查旧版目录、任务数据库及模型配置。原始文件未更改。');
        }

        return count;
    }
}
