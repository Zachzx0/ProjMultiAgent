import { setImmediate } from 'node:timers/promises';
import type { CliBinding } from '../shared/cli.js';
import { canRetryFresh, type ChatMessage, type Execution, type TaskSnapshot } from '../shared/contracts.js';
import { reviewFields, taskReviewKinds } from '../shared/reviews.js';
import { readReviewModes } from './input.js';
import { failureMessage } from './cli/assessment.js';
import type { CliService } from './cli/service.js';
import { SampleDirectory } from './cli/workspace.js';
import type { ChangeFeed } from './events.js';
import { Problem } from './problem.js';
import { alreadyApplied, applyChanges, checkRepairPaths, matchesWrites, projectDirectory, recordWrites } from './project.js';
import type { WorkbenchStore } from './store.js';
import { performTurn } from './turn.js';
import { TaskAcp } from './cli/acp.js';
import { checkProjectTeam } from './cli/host.js';
import type { AuthorReceipt } from './materials.js';
import {
    advanceReview, checkpoint, decide, dispatchMessage, finishExecution, initialExecution, isReview, setTaskReviewMode, stageTitle
} from './workflow.js';
import { runProjectScript } from './cli/process.js';
import { ExecutionOutput } from './output.js';
import { prepareBaseline } from './versioning.js';
import { beginRepair, checkLabel, confirmScripts, prepareChecks, projectStep } from './checks.js';
import { profileDigest, runProfileCommand } from './profiles.js';
import { cliLimits } from '../shared/timeouts.js';
import { agentKey, executorMembers, maxParallelMembers, roleName, scheduledTurns } from '../shared/agents.js';
import type { TeamChange } from './team.js';

interface Environment {
    store: WorkbenchStore;

    cli: CliService;

    feed: ChangeFeed;

    lifetime: AbortSignal;

    savedRoot: string;
}

interface Step {
    state: Execution;

    status: string;

    messages: ChatMessage[];
}

interface LeadDecision {
    controller: AbortController;

    signal: AbortSignal;

    release: PromiseWithResolvers<void>;
}

function sameMember(key: string, binding: CliBinding): boolean {

    return agentKey(binding) === key;
}

function checkWorkSession(task: TaskSnapshot, message: ChatMessage, bIndependent: boolean): void {

    if (message.sessionId) {
        for (const event of task.events) {
            for (const previous of event.messages ?? []) {
                if (previous.sessionId !== message.sessionId) {
                    continue;
                }

                if (previous.requestId) {
                    throw new Problem(422, '工作调用误用了对话会话，请检查新会话参数。');
                }

                if (previous.agentId) {
                    if (previous.agentId !== message.agentId) {
                        throw new Problem(422, '不同任务成员返回了相同会话编号，请检查独立会话参数。');
                    }
                }

                if (bIndependent) {
                    throw new Problem(422, '独立执行或复审复用了历史会话，请检查新会话参数。');
                }
            }
        }
    }
}

export interface Job {
    readonly output: ExecutionOutput;

    completion: Promise<void>;

    interrupt(sequence: number): Promise<TaskSnapshot>;
}

export function prepareExecution(fields: Record<string, unknown>, savedRoot: string, store: WorkbenchStore): Execution {

    const { directory } = fields;
    let path = '';

    if (directory !== undefined) {
        if (directory !== '') {
            path = projectDirectory(directory, savedRoot);
        }
    }

    const settings = store.readSettings();
    const overrides = readReviewModes(fields);

    for (const kind of taskReviewKinds(path)) {
        const { mode } = reviewFields[kind];

        if (overrides[mode] !== undefined) {
            settings[mode] = overrides[mode];
        }
    }

    const state = initialExecution(path, settings);
    state.bBuild = fields.bBuild === true;
    state.bTest = fields.bTest === true;

    if (!path) {
        if (    state.bBuild
            ||  state.bTest) {
            throw new Problem(400, '编译和测试需要指定项目目录。');
        }
    }

    prepareChecks(state, fields, savedRoot);

    return state;
}

export function recoverExecutions(store: WorkbenchStore): void {

    for (const summary of store.list()) {
        if (summary.status !== 'running') {
            continue;
        }

        try {
            const task = store.get(summary.id);
            const state = checkpoint(task);
            state.message = '服务退出时任务尚未结束，请检查进度后继续。';

            if (state.stage === 'apply') {
                state.message = '写入时服务退出。请先核对项目文件，继续时会重新核对原文版本。';
            }

            store.execution(task.id, task.sequence, 'execution_interrupted', state, [{ role: 'system', text: state.message }]);
        } catch {
            console.warn('无法恢复执行进度，已保留原始数据。', summary.id);
        }
    }
}

function commandStep(task: TaskSnapshot, fields: Record<string, unknown>, env: Environment, prepared?: Execution): Step {

    const { action, feedback } = fields;
    const messages: ChatMessage[] = [];
    let state: Execution;
    let status = 'running';

    if (action === 'start') {
        if (task.status !== 'ready') {
            throw new Problem(409, '仅已完成验证且尚未执行的任务可开始。');
        }

        state = prepared ?? prepareExecution(fields, env.savedRoot, env.store);

        if (state.directory) {
            checkProjectTeam(task.bindings ?? []);
        }

        state.startedAt = Date.now();
        const scope = state.directory ? '经复审或人工采纳后写入 ' + state.directory : '本次仅在会话中交付成果。';
        messages.push({ role: 'dispatch', text: '启动任务。' + scope });
    } else if (    action === 'resume'
               ||  action === 'resume_continuous'
               ||  action === 'resume_limited'
               ||  action === 'retry_fresh') {
        if (    task.status !== 'execution_failed'
            &&  task.status !== 'execution_interrupted') {
            throw new Problem(409, '当前任务无需继续。');
        }

        state = checkpoint(task);

        if (action === 'retry_fresh') {
            if (!canRetryFresh(task)) {
                throw new Problem(409, '只能为已保存会话的项目主办步骤新开会话。');
            }

            state.authorSession = '';
            messages.push({ role: 'user', text: '用新会话重试当前主办步骤。' });
        } else if (action !== 'resume') {
            setTaskReviewMode(state, action === 'resume_continuous', messages);
        }
    } else if (action === 'confirm_checks') {
        state = checkpoint(task);

        if (task.status !== 'execution_failed') {
            throw new Problem(409, '仅暂停中的检查可重新确认脚本。');
        }

        if (!['build', 'test'].includes(state.stage)) {
            throw new Problem(409, '当前步骤没有待确认的脚本。');
        }

        confirmScripts(state, env.savedRoot);
        state.stage = state.bBuild ? 'build' : 'test';
        messages.push({ role: 'user', text: '已核对脚本变更，本任务重新运行所选检查。' });
    } else if (action === 'regenerate') {
        state = checkpoint(task);

        if (task.status !== 'execution_failed') {
            throw new Problem(409, '仅在写入失败后可重新生成改动。');
        }

        if (state.stage !== 'apply') {
            throw new Problem(409, '当前步骤无需重新生成改动。');
        }

        state.stage = 'code';
        delete state.assignments;
        delete state.contributions;

        if (!state.appliedFiles) {
            delete state.gitBase;
        }

        state.round = 1;
        state.authorSession = '';
        state.reviews = [];
        state.changes = [];
        state.result = '';
        state.feedback = '上次文件写入失败，请重新读取磁盘原文，保留用户的最新修改并生成新的候选。';
        messages.push({ role: 'user', text: '根据项目现状重新生成改动并复审。' });
    } else if (task.status === 'awaiting_review') {
        state = checkpoint(task);
        status = decide(state, action, feedback, messages);
    } else {
        throw new Problem(409, '当前任务无法执行此操作。');
    }

    // 无项目时每个作业使用独立临时目录，跨作业用完整材料恢复上下文。
    if (!state.directory) {
        state.authorSession = '';
    }

    return { state, status, messages };
}

export class TaskExecution implements Job {
    public readonly output: ExecutionOutput;

    private readonly acp: TaskAcp;

    private authorReceipt?: AuthorReceipt;

    private revision = new AbortController();

    private decision?: LeadDecision;

    private readonly controller = new AbortController();

    private readonly signal: AbortSignal;

    private team: CliBinding[];

    private readonly active = new Map<string, AbortController>();

    private readonly failures = new Map<string, unknown>();

    private wake = Promise.withResolvers<void>();

    private bRecoverWrite: boolean;

    public readonly completion: Promise<void>;

    public constructor(
        private task: TaskSnapshot,
        private readonly env: Environment,
        command: Record<string, unknown>,
        prepared?: Execution
    ) {

        this.output = new ExecutionOutput(task.id);
        this.acp = new TaskAcp(task, env.cli.bCodeBuddyAcp);
        this.signal = AbortSignal.any([this.controller.signal, env.lifetime]);
        this.team = task.bindings ?? [];

        const step = commandStep(task, command, env, prepared);
        this.bRecoverWrite = false;

        if (command.action === 'resume') {
            this.bRecoverWrite = step.state.stage === 'apply';
        }

        this.commit(step);
        if (step.status === 'running') {
            this.completion = setImmediate().then(this.run.bind(this));
        } else {
            this.completion = Promise.resolve();
        }
    }

    public get snapshot(): TaskSnapshot {

        return this.task;
    }

    public checkRunning(sequence: number): void {

        if (this.task.sequence !== sequence) {
            throw new Problem(409, '执行进度已更新，请刷新后重试。');
        }

        if (this.task.status !== 'running') {
            throw new Problem(409, '任务已停止。');
        }

        if (this.signal.aborted) {
            throw new Problem(409, '正在中断，请稍后刷新。');
        }
    }

    public beginLeadDecision(): AbortSignal {

        this.checkRunning(this.task.sequence);

        if (this.decision) {
            throw new Problem(409, '主 Agent 正在处理上一条消息。');
        }

        const controller = new AbortController();
        const signal = AbortSignal.any([this.signal, this.revision.signal, controller.signal]);
        const release = Promise.withResolvers<void>();
        this.decision = { controller, signal, release };
        signal.addEventListener('abort', this.endLeadDecision.bind(this, signal), { once: true });

        return signal;
    }

    public endLeadDecision(signal: AbortSignal): void {

        const decision = this.decision;

        if (decision) {
            if (decision.signal === signal) {
                delete this.decision;
                decision.release.resolve();
            }
        }
    }

    public synchronize(snapshot: TaskSnapshot, change?: TeamChange): void {

        this.task = snapshot;
        let bReset = false;

        if (change) {
            if (this.decision) {
                this.decision.controller.abort();
            }

            this.team = change.update.bindings;
            bReset = change.bReset;

            if (bReset) {
                this.revision.abort();
                this.revision = new AbortController();
            }

            for (const key of change.affected) {
                const controller = this.active.get(key);

                if (controller) {
                    controller.abort();
                }

                this.failures.delete(key);
                this.output.forget(key);
            }

            this.wake.resolve();
        }

        this.output.advance(snapshot.sequence, bReset);
    }

    public async interrupt(sequence: number): Promise<TaskSnapshot> {

        this.checkRunning(sequence);
        this.controller.abort();
        await this.completion;

        return this.task;
    }

    public instruct(sequence: number, text: string, reply?: ChatMessage, context = ''): TaskSnapshot {

        this.checkRunning(sequence);
        const previous = checkpoint(this.task);

        if (!['plan', 'plan_review', 'code', 'code_review'].includes(previous.stage)) {
            throw new Problem(409, '项目已进入写入或检查阶段，不能追加需求。');
        }

        const instructions = [...(previous.instructions ?? [])];

        if (previous.feedback) {
            instructions.push(previous.feedback);
        }

        if (context) {
            instructions.push(context);
        }

        instructions.push(text);

        if (instructions.join('\n').length > 50000) {
            throw new Problem(400, '追加需求累计超过 50,000 字，请整理后重新提交。');
        }

        const state = initialExecution(previous.directory, previous.settings);
        state.startedAt = previous.startedAt;
        state.instructions = instructions;
        state.memberInstructions = previous.memberInstructions;
        state.bBuild = previous.bBuild;
        state.bTest = previous.bTest;
        state.profile = previous.profile;
        state.profileHash = previous.profileHash;
        state.repairLimit = previous.repairLimit;
        state.repairRound = previous.repairRound;
        state.repairLog = previous.repairLog;
        state.appliedFiles = previous.appliedFiles;
        state.gitBase = previous.gitBase;
        const first = reply ?? { role: 'user', text: '追加需求\n' + text };
        const messages = [first, { role: 'system', text: '已停止旧版本派工，按最新要求重新制定方案。' }];

        // 先持久化新版本，再取消旧调用。旧调用退出前不会启动下一轮。
        this.commit({ state, status: 'running', messages });
        delete this.authorReceipt;
        this.revision.abort();
        this.revision = new AbortController();

        return this.task;
    }

    private commit(step: Step): void {

        const { state, status, messages } = step;
        let role = 'system';

        if (status === 'running') {
            delete state.failedAgentIds;

            if (state.stage === 'apply') {
                if (!this.bRecoverWrite) {
                    prepareBaseline(state, this.env.savedRoot);
                }
            }

            state.message = dispatchMessage(state, this.team);
            role = 'dispatch';
        }

        messages.push({ role, text: state.message });

        const { id, sequence, execution } = this.task;
        let bClear = true;

        if (execution) {
            if (isReview(state)) {
                bClear = execution.stage !== state.stage;
            } else if (state.stage === 'code') {
                if (state.assignments) {
                    bClear = !execution.assignments;
                }
            }
        }

        this.task = this.env.store.execution(id, sequence, status, state, messages);
        this.output.advance(this.task.sequence, bClear);
        this.env.feed.taskChanged(this.task);
    }

    private writeProject(state: Execution): void {

        const { savedRoot } = this.env;
        let bApplied = false;

        if (this.bRecoverWrite) {
            bApplied = alreadyApplied(state.directory, state.changes, savedRoot);
            this.bRecoverWrite = false;
        }

        if (!bApplied) {
            this.requirePriorWrites(state);
            checkRepairPaths(state);
            applyChanges(state.directory, state.changes, savedRoot);
        }

        if (state.repairLimit) {
            recordWrites(state);
        }

        const count = state.changes.length;
        state.message = bApplied ? '项目内容已与复审版本一致。' : '已向项目写入 ' + count + ' 项修改。';
        const messages = [{ role: 'system', text: state.message }];
        this.nextCheck(state, messages);
    }

    private nextCheck(state: Execution, messages: ChatMessage[]): void {

        let status = 'running';
        let bBuild = false;
        let bTest = false;

        if (state.stage === 'apply') {
            bBuild = state.bBuild === true;
        }

        if (state.stage !== 'test') {
            bTest = state.bTest === true;
        }

        if (bBuild) {
            state.stage = 'build';
        } else if (bTest) {
            state.stage = 'test';
        } else {
            finishExecution(state);
            state.message = '项目执行完成，已写入 ' + state.changes.length + ' 项修改。';

            if (state.repairRound) {
                state.message = '项目执行完成，经过 ' + state.repairRound + ' 轮自动修复，所选检查均已通过。';
            }
            status = 'completed';
        }

        this.commit({ state, status, messages });
    }

    private requirePriorWrites(state: Execution): void {

        if (state.appliedFiles) {
            if (!matchesWrites(state, this.env.savedRoot)) {
                throw new Problem(409, '前一轮已写入的任务文件发生变化，请核对并恢复文件后再继续修复。');
            }
        }
    }

    private scriptsReady(state: Execution): boolean {

        let bReady = true;

        if (state.profile) {
            const hash = profileDigest(state.directory, this.env.savedRoot, state.profile);

            if (hash !== state.profileHash) {
                bReady = false;
                state.pendingHash = hash;
                state.message = '构建或测试入口已变化，已暂停检查。请先在本机核对配置中的文件，再确认本次变更。';
                this.commit({ state, status: 'execution_failed', messages: [] });
            } else {
                delete state.pendingHash;
            }
        }

        return bReady;
    }

    private finishCheck(state: Execution, name: string, log: string, failure: string): void {

        if (!matchesWrites(state, this.env.savedRoot)) {
            throw new Problem(409, '检查过程中任务文件发生了变化，请先核对项目。');
        }

        if (this.scriptsReady(state)) {
            if (!failure) {
                this.nextCheck(state, [{ role: 'system', text: name + ' 通过。\n' + log }]);
            } else {
                const limit = state.repairLimit ?? 0;
                const stage = state.stage === 'build' ? '构建' : '测试';
                const text = ' 失败，项目改动已保留。' + failure + '\n' + log;

                if ((state.repairRound ?? 0) < limit) {
                    const message = beginRepair(state, stage + text);
                    this.commit({ state, status: 'running', messages: [message] });
                } else {
                    const reason = limit ? '自动修复已达到 ' + limit + ' 轮上限。继续执行只重试失败的检查。\n' : '';
                    throw new Problem(422, reason + name + text);
                }
            }
        }
    }

    private async checkProject(state: Execution): Promise<void> {

        const name = checkLabel(state);
        const log = this.output.script(name);
        projectDirectory(state.directory, this.env.savedRoot);

        if (!matchesWrites(state, this.env.savedRoot)) {
            throw new Problem(409, '任务文件与已采纳的版本不一致，已停止运行脚本。请先核对并恢复文件。');
        }

        if (this.scriptsReady(state)) {
            let failure = '';
            const output = log.collect.bind(log);

            try {
                if (state.profile) {
                    const command = projectStep(state, state.stage);
                    await runProfileCommand(command, state.directory, this.env.savedRoot, this.signal, output);
                } else {
                    await runProjectScript(state.stage, state.directory, this.signal, output);
                }
            } catch (error) {
                failure = failureMessage(error);
            }

            this.signal.throwIfAborted();
            this.finishCheck(state, name, log.text, failure);
        }
    }

    private saveSession(signal: AbortSignal, id: string): void {

        if (!signal.aborted) {
            const state = checkpoint(this.task);

            if (!state.authorSession) {
                state.authorSession = id;
                const message = { role: 'system', text: '已保存主办会话编号，中断后可续接。', sessionId: id };

                // 标准输出在流事件回调中到达，存储异常不能逃逸到 Node 事件循环。
                try {
                    const { store, feed } = this.env;
                    this.task = store.execution(this.task.id, this.task.sequence, 'running', state, [message]);
                    this.output.advance(this.task.sequence, false);
                    feed.taskChanged(this.task);
                } catch {
                    console.warn('未能提前保存主办会话编号。', this.task.id);
                }
            }
        }
    }

    private async memberTurn(member: number, cwd: string, signal: AbortSignal): Promise<void> {

        const { cli, savedRoot } = this.env;
        const state = checkpoint(this.task);
        const original = this.team[member];
        const binding = await cli.prepareBinding(original, signal);
        signal.throwIfAborted();

        const limits = cliLimits(state.stage, state.settings.timeouts);
        let saveSession;

        if (member === 0) {
            if (!isReview(state)) {
                if (state.directory) {
                    if (binding.config.resumeArgs.includes('{session}')) {
                        saveSession = this.saveSession.bind(this, signal);
                    }
                }
            }
        }

        using preview = this.output.model(member, binding, signal, limits, saveSession);
        const onOutput = preview.collect.bind(preview);
        const monitoring = preview.monitoring();
        let previous;

        if (member === 0) {
            if (!isReview(state)) {
                // 在途调用可能在外部会话留下未提交的内容，失败或取消后不能复用旧回执。
                previous = this.authorReceipt;
                delete this.authorReceipt;
            }
        }

        const result = await performTurn({
            state, requirement: this.task, team: this.team, binding, member, onOutput, savedRoot, cwd, limits: monitoring,
            previous, acp: this.acp
        }, signal);
        signal.throwIfAborted();

        // 让在途工作继续。判定变更意图前，暂不结束复审，避免旧版抢先写入或进入人工采纳。
        if (result.review) {
            while (this.decision) {
                await this.decision.release.promise;
                signal.throwIfAborted();
            }
        }

        cli.checkBinding(binding);
        const bIndependent = result.review !== undefined || result.contribution !== undefined;
        checkWorkSession(this.task, result.message, bIndependent);

        if (result.contribution) {
            const latest = checkpoint(this.task);

            if (!latest.contributions) {
                throw new Problem(409, '当前执行分工已失效。');
            }

            latest.contributions.push(result.contribution);
            this.commit({ state: latest, status: 'running', messages: [result.message] });
        } else if (result.review) {
            // 同一版本并发读取。回执合并到最近提交的快照，不能用派工时的副本覆盖其他成员。
            const latest = checkpoint(this.task);
            const index = this.team.findIndex(sameMember.bind(null, agentKey(original)));

            if (index < 0) {
                throw new Problem(409, '复审成员已离开任务。');
            }

            result.review.member = index;
            const status = advanceReview(latest, result.review, this.team.length, executorMembers(this.team).length);
            this.commit({ state: latest, status, messages: [result.message] });
        } else {
            // 起草期间允许调整尚未开始工作的复审员。
            state.memberInstructions = checkpoint(this.task).memberInstructions;
            this.commit({ state, status: 'running', messages: [result.message] });
            this.authorReceipt = result.receipt;
        }
    }

    private async runMember(member: number, cwd: string, parent: AbortSignal): Promise<void> {

        const key = agentKey(this.team[member]);
        const controller = new AbortController();
        const signal = AbortSignal.any([parent, controller.signal]);
        this.active.set(key, controller);
        this.output.memberStarted(key);

        try {
            await this.memberTurn(member, cwd, signal);
        } catch (error) {
            if (!signal.aborted) {
                this.failures.set(key, error);
            }
        } finally {
            this.active.delete(key);
            this.output.memberFinished(key, this.failures.has(key));
            this.wake.resolve();
        }
    }

    private schedule(state: Execution, cwd: string, signal: AbortSignal): void {

        const members = scheduledTurns(state, this.team);

        if (!members.length) {
            throw new Problem(409, '没有可复审当前版本的成员。');
        }

        for (const member of members) {
            if (this.active.size >= maxParallelMembers) {
                break;
            }

            const key = agentKey(this.team[member]);

            if (this.active.has(key)) {
                continue;
            }

            if (!this.failures.has(key)) {
                void this.runMember(member, cwd, signal);
            }
        }
    }

    private async dispatch(state: Execution, cwd: string, signal: AbortSignal): Promise<void> {

        this.failures.clear();

        // 只结束被换下的进程。其余成员继续运行，按稳定身份合并回执，不依赖旧下标。
        for (;;) {
            this.wake = Promise.withResolvers<void>();

            if (!signal.aborted) {
                if (this.task.status === 'running') {
                    const current = checkpoint(this.task);

                    if (current.stage === state.stage) {
                        if (current.round === state.round) {
                            this.schedule(current, cwd, signal);
                        }
                    }
                }
            }

            if (!this.active.size) {
                break;
            }

            await this.wake.promise;
        }

        signal.throwIfAborted();

        if (this.failures.size) {
            throw new Problem(422, this.describeFailures(state));
        }
    }

    private describeFailures(state: Execution): string {

        const lines = [stageTitle(state) + ' · 第 ' + state.round + ' 轮'];

        // 并发调用结束的先后顺序不固定，按本轮成员顺序展示每一条已脱敏的原因。
        for (const [index, binding] of this.team.entries()) {
            const key = agentKey(binding);

            if (this.failures.has(key)) {
                const member = roleName(index, binding) + ' · ' + binding.verification.model;
                const reason = failureMessage(this.failures.get(key));
                lines.push(member + '　' + reason);
            }
        }

        return lines.join('\n');
    }

    private async step(cwd: string): Promise<void> {

        const state = checkpoint(this.task);

        if (state.stage === 'apply') {
            this.writeProject(state);
        } else if (    state.stage === 'build'
                   ||  state.stage === 'test') {
            await this.checkProject(state);
        } else {
            this.requirePriorWrites(state);
            const revision = this.revision.signal;
            const signal = AbortSignal.any([this.signal, revision]);

            try {
                await this.dispatch(state, cwd, signal);
            } catch (error) {
                if (!revision.aborted) {
                    throw error;
                }
            }
        }
    }

    private async run(): Promise<void> {

        try {
            await using folder = new SampleDirectory('execution');
            await using connections = this.acp;
            // 持有到整个任务结束，在临时目录之前释放各成员连接。
            void connections;
            const cwd = checkpoint(this.task).directory || folder.path;

            while (this.task.status === 'running') {
                this.signal.throwIfAborted();
                await this.step(cwd);
            }
        } catch (error) {
            const state = checkpoint(this.task);
            let status = 'execution_failed';
            state.message = failureMessage(error);

            if (this.signal.aborted) {
                status = 'execution_interrupted';
                state.message = this.controller.signal.aborted ? '用户已中断执行。' : '服务退出，执行已中断。';
            } else if (this.failures.size > 0) {
                state.failedAgentIds = [...this.failures.keys()];
            }

            if (this.task.status === 'running') {
                this.commit({ state, status, messages: [] });
            }
        }
    }
}
