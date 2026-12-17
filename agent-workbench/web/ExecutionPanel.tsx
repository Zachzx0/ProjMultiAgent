import { Component, type ChangeEvent, type ReactElement } from 'react';
import { canRetryFresh, type Execution, type Review } from '../shared/contracts';
import { canContinueReview, displayStage, reviewPolicy } from '../shared/reviews';
import { reviewProgressText } from '../shared/ReviewSettings';
import { errorText, executeTask, type LaunchOptions } from './api';
import { GitPanel } from './GitPanel';
import { stepLabel } from './ProjectChecks';
import { StreamPreview } from './StreamPreview';
import { Launch } from './Launch';
import { Changes } from './Changes';
import { StopTask, type ProgressProps } from './TaskProgress';

const stages = new Map([
    ['plan', '制定方案'], ['plan_review', '方案复审'], ['code', '执行方案'],
    ['result_review', '成果复审'], ['code_review', '代码复审'], ['apply', '写入项目'], ['build', '构建项目'], ['test', '运行测试'], ['done', '完成']
]);

function conclusion(review: Review, index: number): ReactElement {

    return <p key={index}><strong>{review.reviewer} · {review.verdict === 'accept' ? '通过' : '要求修改'}</strong>
        <br />{review.reason}</p>;
}

function checks(state: Execution): ReactElement {

    const { profile, bBuild, bTest, repairLimit = 0, repairRound = 0 } = state;
    let build = 'npm run build';
    let test = 'npm test';

    if (profile) {
        build = '未配置';
        test = '未配置';

        if (profile.build) {
            build = stepLabel(profile.build);
        }

        if (profile.test) {
            test = stepLabel(profile.test);
        }
    }

    return <>
        {profile && <p>项目配置 · {profile.name}</p>}
        {bBuild && <p>写入后构建 · {build}</p>}
        {bTest && <p>写入后测试 · {test}</p>}
        {(bBuild || bTest) && <p>自动修复 · {repairLimit ? repairRound + ' / ' + repairLimit + ' 轮' : '关闭'}</p>}
    </>;
}

function output(state: Execution): ReactElement {

    const bDone = state.stage === 'done';

    return <div className="execution-output">
        {state.plan && <details><summary>方案</summary><pre>{state.plan}</pre></details>}
        {state.result && <details key={state.stage} open={bDone}>
            <summary>{bDone ? '执行结果' : '候选成果'}</summary><pre>{state.result}</pre>
        </details>}
        <Changes items={state.changes} />
        {state.repairLog && <details><summary>修复日志</summary><pre>{state.repairLog}</pre></details>}
        {state.reviews.length > 0 && <details>
            <summary>复审结论（{state.reviews.length}）</summary>{state.reviews.map(conclusion)}
        </details>}
    </div>;
}

export class ExecutionPanel extends Component<ProgressProps> {
    public state = { feedback: '', error: '' };

    private change(event: ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ feedback: event.target.value });
    }

    private async run(action: string, options?: LaunchOptions): Promise<void> {

        const { task, onBusy, onSaved } = this.props;
        const feedback = action === 'revise' ? this.state.feedback : undefined;
        onBusy(true);
        this.setState({ error: '' });

        try {
            const next = await executeTask(task, action, options, feedback);
            if (action !== 'continue_review') {
                this.setState({ feedback: '' });
            }

            onSaved(next);
        } catch (error) {
            this.setState({ error: errorText(error) });
        } finally {
            onBusy(false);
        }
    }

    private changeMode(action: string): void {

        let warning = '从当前步骤继续，本任务当前这类复审将不限轮数，直至通过。可随时中断，可能产生额外费用。';

        if (action === 'continue_review') {
            warning = '按已有复审意见继续修订，直至通过。仅更改本任务当前这类复审，可随时中断，可能产生额外费用。';
        } else if (action === 'resume_limited') {
            warning = '恢复本任务当前这类复审的原轮数上限，保留已执行的轮数。继续调用模型可能产生费用。';
        }

        if (window.confirm(warning)) {
            void this.run(action);
        }
    }

    private retryFresh(): void {

        if (window.confirm('新会话将放弃原会话上下文，重新执行当前步骤，可能产生额外费用。确定用新会话重试吗？')) {
            void this.run('retry_fresh');
        }
    }

    private confirmChecks(): void {

        if (window.confirm('请先检查磁盘上的脚本及其改动。确认后将继续执行，仅授权本任务，不会覆盖项目已保存配置。确定继续吗？')) {
            void this.run('confirm_checks');
        }
    }

    private controls(state: Execution): ReactElement {

        const { task, bDisabled } = this.props;
        const { feedback } = this.state;
        let controls = <></>;

        if (task.status === 'running') {
            controls = <StopTask {...this.props} />;
        } else if (    task.status === 'execution_failed'
                   ||  task.status === 'execution_interrupted') {
            const resume = <button className="primary" disabled={bDisabled}
                onClick={this.run.bind(this, 'resume', undefined)}>继续执行</button>;
            controls = resume;

            const { bAvailable, bContinuous } = reviewPolicy(state);

            if (bAvailable) {
                const action = bContinuous ? 'resume_limited' : 'resume_continuous';
                controls = <div className="decision">
                    <button className="secondary" disabled={bDisabled} onClick={this.changeMode.bind(this, action)}>
                        {bContinuous ? '恢复限次并继续' : '开启持续模式并继续'}
                    </button>
                    {resume}
                </div>;
            }

            if (canRetryFresh(task)) {
                controls = <div className="decision">
                    <p>继续执行会尝试恢复原会话。若会话已失效，可用新会话重试当前步骤，可能再次计费。</p>
                    <p className="session-id">会话 ID · {state.authorSession}</p>
                    <button className="secondary" disabled={bDisabled}
                        onClick={this.retryFresh.bind(this)}>用新会话重试</button>
                    {controls}
                </div>;
            } else if (task.status === 'execution_failed') {
                if (    state.stage === 'build'
                    ||  state.stage === 'test') {
                    if (state.pendingHash) {
                        controls = <div className="decision">
                            <button className="secondary" disabled={bDisabled}
                                onClick={this.run.bind(this, 'resume', undefined)}>重新核对脚本</button>
                            <button className="primary" disabled={bDisabled}
                                onClick={this.confirmChecks.bind(this)}>确认脚本变更并继续</button>
                        </div>;
                    }
                } else if (state.stage === 'apply') {
                    controls = <div className="decision">
                        <p>重新生成改动会让模型重新读取项目，生成新改动并在复审通过后写入。</p>
                        <button className="secondary" disabled={bDisabled}
                            onClick={this.run.bind(this, 'regenerate', undefined)}>重新生成改动</button>
                        {resume}
                    </div>;
                }
            }
        } else if (task.status === 'awaiting_review') {
            let warning = '采纳后将按此方案继续执行。';

            if (state.stage === 'code_review') {
                warning = state.directory ? '采纳后会将候选改动写入项目。' : '采纳后将完成任务。';
            }

            let bReviseDisabled = bDisabled;

            if (!bReviseDisabled) {
                bReviseDisabled = !feedback.trim();
            }

            controls = <div className="decision">
                <p>{warning}</p>
                <textarea aria-label="修改意见" maxLength={4000} disabled={bDisabled} value={feedback}
                    placeholder="如需修改，请写下意见并提交给主办模型" onChange={this.change.bind(this)} />
                {canContinueReview(state) && <button className="secondary" disabled={bDisabled}
                    onClick={this.changeMode.bind(this, 'continue_review')}>开启持续模式并继续</button>}
                <button className="secondary" disabled={bDisabled} onClick={this.run.bind(this, 'accept', undefined)}>人工采纳</button>
                <button className="primary" disabled={bReviseDisabled}
                    onClick={this.run.bind(this, 'revise', undefined)}>提交修改意见</button>
            </div>;
        }

        return controls;
    }

    public render(): ReactElement {

        const { task, bDisabled } = this.props;
        const { execution, bindings = [] } = task;
        const { error } = this.state;
        let panel = <></>;

        if (execution) {
            panel = <section className="execution">
                <div role="status">
                    <h2>{stages.get(displayStage(execution))} · 第 {execution.round} 轮
                        {reviewPolicy(execution).bContinuous && ' · 持续模式'}</h2>
                    <p>{reviewProgressText(task, '已达到 %n 轮上限，仍有修改意见。可开启持续模式、补充意见或人工采纳。')}</p>
                    {execution.message === 'CLI 执行失败（退出码 -4058）' &&
                        <p>上次启动时找不到程序或工作目录。请核对项目路径。若桌面版 Codex 已更新，继续执行时会尝试修复入口并按需复验模型，可能消耗额度。</p>}
                    <p>{execution.directory || '仅在会话中交付'}</p>
                    {checks(execution)}
                </div>
                {error && <div role="alert" className="error">{error}</div>}
                {this.controls(execution)}
                {task.status === 'running' && <StreamPreview task={task} />}
                {task.status === 'completed' && <GitPanel {...this.props} execution={execution} />}
                {output(execution)}
            </section>;
        } else if (task.status === 'ready') {
            if (bindings.length > 0) {
                panel = <section className="execution">
                    <h2>模型已就绪</h2>
                    <Launch key={task.sequence} bindings={bindings} label="开始执行" bDisabled={bDisabled}
                        launch={this.run.bind(this, 'start')} />
                    {error && <div role="alert" className="error">{error}</div>}
                </section>;
            }
        }

        return panel;
    }
}
