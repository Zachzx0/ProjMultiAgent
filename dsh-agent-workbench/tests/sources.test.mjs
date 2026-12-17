import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

async function loadHistory() {

    using temp = mkdtempDisposableSync(join(tmpdir(), 'awb-sources-'));
    const outfile = join(temp.path, 'history.mjs');
    await build({
        stdin: {
            contents: "export { Conversation } from './conversation'; export { Details } from './details'; " +
                "export { en, zh } from './messages'; export { en as advancedEn, zh as advancedZh } from '../advanced'; " +
                "export { ReviewSettings, TaskReviewSettings } from '@workbench/ReviewSettings'; " +
                "export { taskReviewModes } from '@workbench/reviews';",
            resolveDir: join(import.meta.dirname, '../src/client/workspace')
        },
        tsconfig: join(import.meta.dirname, '../tsconfig.json'),
        alias: { react: import.meta.resolve('react') }, external: [import.meta.resolve('react')],
        bundle: true, platform: 'node', format: 'esm', target: 'node24', loader: { '.css': 'empty' }, outfile
    });

    return await import(pathToFileURL(outfile).href);
}

const historyBundle = await loadHistory();
const { Conversation, Details, ReviewSettings, TaskReviewSettings, taskReviewModes } = historyBundle;
const en = { ...historyBundle.en, ...historyBundle.advancedEn };
const zh = { ...historyBundle.zh, ...historyBundle.advancedZh };

function translate(messages, key) {

    return messages[key];
}

function history(message, language) {

    const event = { sequence: 75, kind: 'execution', createdAt: '2026-12-15T14:35:00Z', messages: [message] };
    const task = { status: 'completed', sequence: 80, events: [event] };
    const props = { task, t: translate.bind(null, language), output: { entries: [] } };

    return renderToStaticMarkup(React.createElement(Conversation, props));
}

function showSources() {

    const source = {
        member: 3, provider: 'Hunyuan', model: 'hy4-flash-free', transport: 'acp', toolCalls: 0,
        bResultQuoted: false, matchingChanges: [0]
    };
    const second = {
        member: 4, provider: 'Example', model: 'other', transport: 'cli',
        bResultQuoted: true, matchingChanges: []
    };
    const item = {
        role: 'agent', text: '整合成果', reviewSources: [source, second],
        changes: [
            { path: 'scene <A>.json', before: '', after: '{}' },
            { path: 'report.md', before: '', after: '摘要' }
        ]
    };
    const rendered = history(item, zh);
    assert.match(rendered, /<details class="wb-change wb-sources"><summary>分工来源 · 2<\/summary>/);
    assert.match(rendered, /执行 3 · Hunyuan \/ hy4-flash-free/);
    assert.match(rendered, /acp · 观察到的工具调用次数 0/);
    assert.match(rendered, /cli · 观察到的工具调用次数 未知/);
    assert.match(rendered, /没有完整引用/);
    assert.match(rendered, /包含成员提交的完整正文/);
    assert.match(rendered, /#1 · scene &lt;A&gt;\.json/);
    assert.doesNotMatch(rendered, /#2 · report|<A>|<details open/);
    assert.match(history(item, en), /Contribution sources · 2/);
    assert.match(history(item, en), /Observed tool calls Unknown/);
}

function skipEmptySources() {

    const item = { role: 'agent', text: '旧版整合结果' };

    for (const message of [item, { ...item, reviewSources: [] }]) {
        const rendered = history(message, zh);
        assert.match(rendered, /旧版整合结果/);
        assert.doesNotMatch(rendered, /wb-sources|分工来源/);
    }
}

function renderProgress(stage, status, changes, language, overrides = {}) {

    const execution = {
        stage, round: 5, changes, reviews: [], plan: '方案', result: '成果', directory: 'project',
        settings: { planReviewLimit: 3, codeReviewLimit: 3 }, ...overrides
    };
    const task = { id: 'task', status, sequence: 86, execution, events: [], title: '任务', content: '要求' };
    const props = { task, t: translate.bind(null, language), output: { entries: [] }, catalog: { entries: [] } };

    return renderToStaticMarkup(React.createElement(Details, props));
}

function showPendingChanges() {

    const draft = { path: '草案.md', before: '', after: '完整<草案>', digest: '' };
    const edit = { path: '报告.md', before: '旧值', after: '新值', digest: '123' };
    const changes = [draft, edit];
    const interrupted = renderProgress('code', 'execution_failed', changes, zh);
    assert.match(interrupted, /上轮有 2 项候选改动尚未写入项目/);
    assert.match(interrupted, /新增 · 草案.md<\/summary><pre>完整&lt;草案&gt;<\/pre>/);
    assert.match(interrupted, /替换 · 报告.md<\/summary><div class="wb-compare">/);
    assert.doesNotMatch(interrupted, /本轮有 2 项|完整<草案>/);

    const review = renderProgress('code_review', 'awaiting_review', changes, zh);
    assert.match(review, /本轮有 2 项改动尚未写入项目/);
    assert.doesNotMatch(review, /上轮有/);
    const rename = { ...edit, operation: 'rename', destination: '存档.md' };
    const remove = { ...edit, path: '旧.md', operation: 'delete', after: '' };
    const removals = renderProgress('code_review', 'awaiting_review', [rename, remove], zh);
    assert.match(removals, /重命名 · 报告.md → 存档.md/);
    assert.match(removals, /删除文件 · 旧.md/);

    assert.match(renderProgress('code', 'running', changes, en), /previous round/);
    assert.match(renderProgress('code_review', 'running', changes, en), /after approval/);
    assert.doesNotMatch(renderProgress('code', 'running', [], zh), /尚未写入项目/);
    assert.doesNotMatch(renderProgress('apply', 'execution_interrupted', changes, zh), /尚未写入项目/);
    assert.doesNotMatch(renderProgress('done', 'completed', changes, zh), /尚未写入项目/);
}

function showContinuousReview() {

    const reviews = [{ reviewer: 'beta', verdict: 'revise', reason: '补充测试' }];
    const message = '成果复审达到上限，仍有修改意见。请确认采纳或补充意见。';
    const held = renderProgress('code_review', 'awaiting_review', [], zh, { reviews, message, round: 11 });
    assert.match(held, /代码复审 · 第 11 轮/);
    assert.match(held, /已达到 3 轮上限/);
    assert.doesNotMatch(held, /成果复审达到上限/);
    assert.match(held, /开启持续模式并继续/);
    const text = renderProgress('code_review', 'awaiting_review', [], zh, { reviews, directory: '' });
    assert.match(text, /成果复审 · 第 5 轮/);
    assert.match(text, /开启持续模式并继续/);
    const plan = renderProgress('plan_review', 'awaiting_review', [], en, { reviews });
    assert.match(plan, /Enable continuous mode and continue/);
    const accepted = [{ ...reviews[0], verdict: 'accept' }];
    const approval = renderProgress('code_review', 'awaiting_review', [], zh, { reviews: accepted });
    assert.doesNotMatch(approval, /开启持续模式并继续/);

    const settings = { planReviewLimit: 3, codeReviewLimit: 3, bContinuousCodeReview: true };
    const active = renderProgress('code_review', 'running', [], zh, { settings });
    assert.match(active, /代码复审 · 第 5 轮 · 持续模式/);
    const paused = renderProgress('code', 'execution_interrupted', [], zh, { settings });
    assert.match(paused, /恢复限次并继续/);
    assert.doesNotMatch(renderProgress('apply', 'execution_failed', [], zh, { settings }), /持续模式|恢复限次/);
    assert.match(renderProgress('plan', 'execution_interrupted', [], zh), /开启持续模式并继续/);
}

class ReviewForm {
    original = { planReviewLimit: 3, codeReviewLimit: 7 };

    settings = this.original;

    labels = { plan: zh.advPlanReview, code: zh.advCodeReview, result: zh.advResultReview };

    update(settings) {

        this.settings = settings;
    }

    render() {

        return new ReviewSettings({
            labels: this.labels, settings: this.settings, original: this.original, bDisabled: false,
            limitSuffix: zh.advRounds, continuous: zh.advContinuous, onChange: this.update.bind(this)
        }).render();
    }

    change(index, input) {

        const row = this.render().props.children[index];
        const [rounds, mode] = row.props.children;
        let control = mode.props.children[0];

        if (input.name.endsWith('Limit')) {
            control = rounds.props.children.at(-1);
        }

        assert.equal(control.props.name, input.name);
        control.props.onChange({ currentTarget: input });
    }
}

function editReviewDefaults() {

    const form = new ReviewForm();
    const controls = renderToStaticMarkup(form.render());
    assert.equal(controls.match(/type="checkbox"/g).length, 3);
    assert.equal(controls.match(/type="number"/g).length, 3);
    assert.equal(controls.match(/value="7"/g).length, 2);
    assert.doesNotMatch(controls, /checked=""|disabled=""/);
    form.change(2, { name: 'codeReviewLimit', valueAsNumber: 4 });
    form.change(1, { name: 'bContinuousResultReview', checked: true });
    assert.equal(form.settings.resultReviewLimit, 7);
    assert.equal(form.settings.codeReviewLimit, 4);
    assert.equal(form.settings.bContinuousResultReview, true);
    const selected = renderToStaticMarkup(form.render());
    assert.equal(selected.match(/disabled=""/g).length, 1);
    assert.equal(selected.match(/checked=""/g).length, 1);
    form.change(1, { name: 'bContinuousResultReview', checked: false });
    assert.doesNotMatch(renderToStaticMarkup(form.render()), /checked=""|disabled=""/);
    assert.equal(form.settings.resultReviewLimit, 7);
    form.change(0, { name: 'planReviewLimit', valueAsNumber: Number.NaN });
    form.change(0, { name: 'bContinuousPlanReview', checked: true });
    assert.equal(form.settings.planReviewLimit, 3);
    assert.deepEqual(form.original, { planReviewLimit: 3, codeReviewLimit: 7 });
}

function scopeReviewChoices() {

    const form = new ReviewForm();
    const saved = { ...form.original, bContinuousPlanReview: true, bContinuousCodeReview: true };
    const props = { title: zh.wbTaskReviewModes, modes: saved, labels: form.labels, onChange: form.update.bind(form) };
    const project = renderToStaticMarkup(React.createElement(TaskReviewSettings, { ...props, directory: 'project' }));
    assert.match(project, /持续模式（仅本次任务）/);
    assert.match(project, /代码复审/);
    assert.doesNotMatch(project, /成果复审/);
    assert.equal(project.match(/checked=""/g).length, 2);
    const chat = renderToStaticMarkup(React.createElement(TaskReviewSettings, { ...props, directory: '' }));
    assert.match(chat, /成果复审/);
    assert.doesNotMatch(chat, /代码复审/);
    assert.equal(chat.match(/checked=""/g).length, 1);
    assert.deepEqual(taskReviewModes(saved, ''), { bContinuousPlanReview: true, bContinuousResultReview: false });
    assert.deepEqual(taskReviewModes(saved, 'project'), { bContinuousPlanReview: true, bContinuousCodeReview: true });
}

test('限次任务可以直接续跑，持续复审能切回限次，人工确认仍单独处理', showContinuousReview);
test('三个持续模式独立切换，旧设置拆分后保留各自轮数', editReviewDefaults);
test('仅本次任务的开关只显示并发送对应复审类型', scopeReviewChoices);
test('未写入的上轮候选与本轮待审改动分别提示，新文件展示全文，写入阶段不推断状态', showPendingChanges);
test('整合消息默认折叠来源，按当轮文件展示，区分未统计和零次调用', showSources);
test('旧版消息和没有来源的消息保持原样', skipEmptySources);
