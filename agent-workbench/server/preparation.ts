import { setImmediate } from 'node:timers/promises';
import { describeAgent, type CliBinding, type CliChoice } from '../shared/cli.js';
import type { Preparation, TaskSnapshot } from '../shared/contracts.js';
import { failureMessage } from './cli/assessment.js';
import type { CliService } from './cli/service.js';
import type { ChangeFeed } from './events.js';
import { Problem } from './problem.js';
import type { WorkbenchStore } from './store.js';
import { ExecutionOutput } from './output.js';

const interruption = '上次验证因工作台服务退出而中断。请确认后继续验证。';
const userInterruption = '用户已中断模型验证。任务和当前进度已保存，可继续验证。';

export function recoverPreparations(store: WorkbenchStore): void {

    // 服务上次可能被强制退出。需要用户明确续接，避免重放可能已计费的调用。
    for (const summary of store.list()) {
        if (summary.status !== 'preparing') {
            continue;
        }

        try {
            const task = store.get(summary.id);
            const bindings = task.bindings ?? [];
            const total = (task.choices ?? []).length;

            const progress = { completed: bindings.length, total, message: interruption };
            store.progress(task.id, task.sequence, 'interrupted', progress, bindings);
        } catch {
            // 单份损坏的快照不能让所有会话都无法打开。
            console.warn('无法恢复此任务的验证进度，已保留原始数据。', summary.id);
        }
    }
}

export function retryPreparation(store: WorkbenchStore, id: string, sequence: number, selection?: CliChoice[]): TaskSnapshot {

    const task = store.get(id);

    if (task.sequence !== sequence) {
        throw new Problem(409, '任务已更新，请刷新后重试。');
    }

    if (    task.status !== 'failed'
        &&  task.status !== 'interrupted') {
        throw new Problem(409, '当前任务无需重试。');
    }

    const choices = selection ?? task.choices ?? [];

    if (choices.length === 0) {
        throw new Problem(400, '请先选择需要验证的模型。');
    }

    const preparation = { completed: 0, total: choices.length, message: '准备验证所选模型。' };

    return store.progress(id, sequence, 'preparing', preparation, [], choices);
}

function failedBinding(binding: CliBinding): boolean {

    return !binding.verification.bPassed;
}

function resultMessage(binding: CliBinding): string {

    const { config, verification } = binding;
    const result = verification.bPassed ? ' 验证通过。' : ' 验证失败。' + verification.message;

    return describeAgent(config, verification) + result;
}

export class TaskPreparation {
    public readonly output: ExecutionOutput;

    private readonly controller = new AbortController();

    private completed: CliBinding[] = [];

    private readonly signal: AbortSignal;

    public readonly completion: Promise<void>;

    public get snapshot(): TaskSnapshot {

        return this.task;
    }

    public constructor(
        private task: TaskSnapshot,
        private readonly store: WorkbenchStore,
        private readonly cli: CliService,
        private readonly feed: ChangeFeed,
        lifetime: AbortSignal
    ) {

        this.output = new ExecutionOutput(task.id);
        this.signal = AbortSignal.any([lifetime, this.controller.signal]);
        this.output.advance(task.sequence, true);
        this.completion = setImmediate().then(this.verify.bind(this));
    }

    public async interrupt(sequence: number): Promise<TaskSnapshot> {

        if (sequence !== this.task.sequence) {
            throw new Problem(409, '验证进度已更新，请刷新后重试。');
        }

        if (this.signal.aborted) {
            throw new Problem(409, '正在中断验证，请稍后刷新。');
        }

        // 等待 CLI 进程树退出并释放模型验证锁，再允许续接。
        this.controller.abort();
        await this.completion;

        return this.task;
    }

    private save(status: string, message: string, bindings: CliBinding[]): void {

        const { id, sequence, choices } = this.task;
        const progress: Preparation = { completed: bindings.length, total: (choices ?? []).length, message };
        this.task = this.store.progress(id, sequence, status, progress, bindings);
        this.output.advance(this.task.sequence, true);
        this.feed.taskChanged(this.task);
    }

    private advanced(bindings: CliBinding[]): void {

        this.signal.throwIfAborted();
        this.completed = bindings;

        // 最后一份回执随终态一起保存，即使汇总时发现先前回执已失效。
        if (bindings.length < (this.task.choices ?? []).length) {
            this.save('preparing', resultMessage(bindings[bindings.length - 1]), bindings);
        }
    }

    private async verify(): Promise<void> {

        try {
            this.signal.throwIfAborted();

            const choices = this.task.choices ?? [];

            if (choices.length === 0) {
                throw new Problem(409, '未找到原来的模型选择，请重新选择。');
            }

            const bindings = await this.cli.bindings(choices, this.signal, this.advanced.bind(this), this.output);
            this.signal.throwIfAborted();

            const failed = bindings.find(failedBinding);

            if (failed) {
                this.save('failed', resultMessage(failed), bindings);
            } else {
                this.save('ready', '已通过全部模型验证。', bindings);
            }
        } catch (error) {
            if (this.controller.signal.aborted) {
                this.save('interrupted', userInterruption, this.completed);
            } else if (this.signal.aborted) {
                this.save('interrupted', interruption, this.completed);
            } else {
                this.save('failed', failureMessage(error), this.completed);
            }
        }
    }
}
