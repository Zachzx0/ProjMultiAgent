import assert from 'node:assert/strict';

const endpoint = '**/api/agent-workbench';
const taskId = '55db3213-ec8e-4756-8a49-ef6fc9412026';
const directory = 'C:\\MockProject';
const model = { provider: 'mock', model: 'local-only' };
const config = {
    id: 'mock-tool', name: 'Mock CLI', executable: 'C:\\MockTool.exe', revision: 4, template: 'custom',
    models: [model], runArgs: ['{model}'], resumeArgs: ['{session}'], versionArgs: [], helpArgs: [], format: 'text',
};
const reviewer = {
    ...config, id: 'review-tool', executable: 'C:\\ReviewTool.exe', name: 'Review CLI',
    models: [{ provider: 'mock', model: 'local-review' }],
};
const verification = { ...model, bPassed: true, actualModel: model.model, message: 'mock-receipt' };
const timeouts = { verification: 3, plan: 31, plan_review: 15, code: 120, code_review: 30, idle: 10 };

class AdvancedFixture {
    overview = {
        entries: [],
        templates: [{ key: 'custom', name: 'mock', config: { ...config, id: '', revision: 0 } }],
    };

    settings = { planReviewLimit: 3, codeReviewLimit: 5, timeouts };

    task = {
        id: taskId, title: '模拟完成任务', status: 'completed', sequence: 12, content: 'Mock', events: [],
        updatedAt: '2026-12-01T00:00:00.000Z', bindings: [{ config, verification }],
        execution: { stage: 'code', round: 1, directory, gitBase: 'abc123', changes: [], reviews: [] },
    };

    calls = [];

    bConflict = true;

    async handle(route) {

        const request = route.request();
        let bHandled = false;

        if (request.method() === 'POST') {
            const body = request.postDataJSON();

            if (body.action === 'request') {
                bHandled = await this.respond(route, body);
            } else if (body.action === 'links' || body.action === 'select') {
                await route.fulfill({ json: { ids: [taskId], selected: taskId } });
                bHandled = true;
            }
        }

        if (!bHandled) {
            await route.fallback();
        }
    }

    async respond(route, body) {

        const { path, method, data } = body;
        const entry = { config, check: { bReady: true, version: '1.0', message: 'mock-ready' }, verifications: [] };
        const taskPath = `/api/tasks/${taskId}`;
        let json;
        let status = 200;
        this.calls.push(body);

        if (path === '/api/settings') {
            if (method === 'PUT') {
                if (this.bConflict) {
                    this.bConflict = false;
                    status = 409;
                } else {
                    this.settings = { ...data };
                    delete this.settings.expectedSettings;
                }
            }

            json = status === 409 ? { message: 'mock-conflict' } : this.settings;
        } else if (path === '/api/cli/scan') {
            this.overview.entries = [entry, { ...entry, config: reviewer }];
            json = this.overview;
        } else if (path === '/api/cli/verify') {
            entry.verifications.push(verification);
            this.overview.entries[0] = entry;
            json = entry;
        } else if (path === '/api/cli/assist' || path === '/api/cli/suggest') {
            json = { config, message: `mock ${path}` };
        } else if (path === '/api/cli/pair' || path === '/api/cli/receipt') {
            json = { bPassed: true, message: `mock ${path}`, steps: ['first', 'second'] };
        } else if (path === '/api/cli/save') {
            this.overview.entries[0] = { ...entry, config: { ...data, revision: data.revision + 1 } };
            json = this.overview.entries[0];
        } else if (path === '/api/cli/remove') {
            this.overview.entries.shift();
            json = {};
        } else if (path === '/api/cli') {
            json = this.overview;
        } else if (path === '/api/project/profile') {
            json = { preset: 'npm', bChanged: false, revision: 'v1' };
        } else if (path === '/api/project/save') {
            json = { preset: 'npm', bChanged: false, revision: 'v2', profile: data.profile };
        } else if (path === '/api/tasks') {
            json = [this.task];
        } else if (path === taskPath) {
            json = this.task;
        } else if (path === `${taskPath}/agents`) {
            this.task.sequence += 1;
            this.task.execution.message = 'mock-chat';
            json = this.task;
        } else if (path === `${taskPath}/git`) {
            json = this.git(data);
        }

        const bHandled = json !== undefined;

        if (bHandled) {
            await route.fulfill({ status, json });
        }

        return bHandled;
    }

    git(data) {

        let result = { diff: '+mock-diff' };

        if (data.action !== 'diff') {
            this.task.sequence += 1;

            if (data.action === 'commit') {
                this.task.execution.commitId = 'mock-commit';
            } else if (data.action === 'revert') {
                this.task.execution.revertId = 'mock-revert';
            }

            result = this.task;
        }

        return result;
    }

    posted(path) {

        const matches = [];

        for (const call of this.calls) {
            if (call.path === path) {
                if (call.method !== 'GET') {
                    matches.push(call.data);
                }
            }
        }

        return matches;
    }
}

async function click(container, name) {

    await container.getByRole('button', { name, exact: true }).click();
}

async function checkSettings(root, fixture) {

    await root.getByText('模型与工作台设置', { exact: true }).click();
    const summary = root.getByText('复审轮数与提醒', { exact: true });
    await summary.click();
    await root.getByText(/10、30、60、120 分钟时会提醒，不会自动中断/).waitFor();
    const group = summary.locator('..');
    assert.equal(await group.getByRole('spinbutton').count(), 3);
    assert.equal(await group.getByRole('checkbox').count(), 3);
    await root.getByLabel('方案复审上限').fill('7');
    await group.getByRole('checkbox', { name: '代码复审 · 持续模式' }).check();
    assert.equal(await group.getByLabel('代码复审上限').isDisabled(), true);
    assert.equal(await group.getByLabel('成果复审上限').isEnabled(), true);
    await click(root, '保存配置');
    await root.getByText('mock-conflict').waitFor();
    assert.equal(await root.getByLabel('方案复审上限').inputValue(), '7');
    await click(root, '保存配置');
    await root.getByText('设置已保存', { exact: false }).waitFor();

    const [first, retry] = fixture.posted('/api/settings');
    assert.deepEqual(first.expectedSettings, { planReviewLimit: 3, codeReviewLimit: 5, timeouts });
    assert.deepEqual(first.timeouts, timeouts);
    assert.equal(first.codeReviewLimit, 5);
    assert.equal(first.resultReviewLimit, 5);
    assert.equal(first.bContinuousCodeReview, true);
    assert.equal(first.planReviewLimit, 7);
    assert.deepEqual(first, retry);

    await click(root, '扫描本机');
    await root.locator('summary').filter({ hasText: 'Mock CLI' }).click();
    await click(root, '验证模型');
    assert.equal(fixture.posted('/api/cli/verify').length, 0);
    await click(root, '确认 · 验证模型');
    await root.getByText(/mock-receipt/).waitFor();
    assert.deepEqual(fixture.posted('/api/cli/verify'), [{ choice: { id: config.id, revision: 4, ...model } }]);
    await checkTools(root, fixture);
    await root.getByText('模型与工作台设置', { exact: true }).click();
}

async function checkTools(root, fixture) {

    const choice = { id: config.id, revision: 4, ...model };
    await root.getByText('双模型交接验收', { exact: true }).click();
    await click(root, '查看上次验收');
    await root.getByText('mock /api/cli/receipt').waitFor();
    await root.getByLabel('撰写模型').selectOption({ index: 1 });
    await root.getByLabel('复核模型').selectOption({ index: 2 });
    await click(root, '开始验收');
    assert.equal(fixture.posted('/api/cli/pair').length, 0);
    await click(root, '确认 · 开始验收');
    await root.getByText('mock /api/cli/pair').waitFor();
    assert.deepEqual(fixture.posted('/api/cli/pair'), [{
        author: choice, reviewer: { id: reviewer.id, revision: 4, ...reviewer.models[0] },
    }]);

    await click(root, '编辑配置');
    const query = root.getByLabel('程序名称或本机绝对路径');
    await query.fill('demo --token=placeholder');
    assert.equal(await root.getByRole('button', { name: '按名称或路径填充模板' }).count(), 0);
    await query.fill('mock-tool');
    await click(root, '按名称或路径填充模板');
    await root.getByText('mock /api/cli/suggest').waitFor();
    assert.deepEqual(fixture.posted('/api/cli/suggest'), [{ query: 'mock-tool' }]);
    await root.getByLabel('用于推荐配置的模型').selectOption({ index: 1 });
    await click(root, '智能配置');
    assert.equal(fixture.posted('/api/cli/assist').length, 0);
    await click(root, '确认 · 智能配置');
    await root.getByText('mock /api/cli/assist').waitFor();
    assert.deepEqual(fixture.posted('/api/cli/assist'), [{ query: 'mock-tool', choice }]);

    await root.getByLabel('成员名称').fill('测试成员');
    await click(root, '保存配置');
    await click(root, '确认 · 保存配置');
    await root.locator('summary').filter({ hasText: 'Mock CLI' }).click();
    const [saved] = fixture.posted('/api/cli/save');
    assert.equal(saved.id, config.id);
    assert.equal(saved.revision, 4);
    assert.equal(saved.models[0].agentName, '测试成员');
    await click(root, '删除配置');
    assert.equal(fixture.posted('/api/cli/remove').length, 0);
    await click(root, '确认 · 删除配置');
    await root.locator('summary').filter({ hasText: 'Mock CLI' }).waitFor({ state: 'detached' });
    assert.deepEqual(fixture.posted('/api/cli/remove'), [{ id: config.id, revision: 5 }]);
}

async function checkProject(root, fixture) {

    await root.getByPlaceholder('本机绝对路径').fill(directory);
    await root.getByText('构建、测试与自动修复', { exact: true }).click();
    await click(root, '编辑配置');
    await root.getByLabel('名称', { exact: true }).fill('Mock build');
    await click(root, '保存配置');
    assert.equal(fixture.posted('/api/project/save').length, 0);
    await click(root, '确认 · 保存配置');
    await root.getByText('Mock build', { exact: true }).waitFor();

    const [saved] = fixture.posted('/api/project/save');
    assert.equal(saved.expectedRevision, 'v1');
    assert.equal(saved.confirmed, true);
    assert.equal(saved.directory, directory);
    assert.deepEqual(saved.profile.build.args, ['run', 'build']);

    await root.getByRole('checkbox', { name: /构建.*npm/ }).check();
    const limit = root.getByLabel(/自动修复上限/);
    assert.equal(await limit.inputValue(), '3');
    await limit.selectOption('0');
    assert.equal(await root.getByText(/脱敏日志/).count(), 0);
    await root.getByPlaceholder('本机绝对路径').fill('');
}

async function checkTask(root, fixture) {

    await root.locator('.wb-row').filter({ hasText: fixture.task.title }).click();
    const bar = root.locator('.wb-agent-bar');
    const dialog = root.locator('.wb-agent-dialog');
    await click(bar, '@ 成员');
    assert.equal(await bar.getByRole('button', { name: '下达指令' }).count(), 0);
    assert.equal(await bar.getByRole('button', { name: '角色/模型管理' }).count(), 0);
    await dialog.getByLabel('目标成员').selectOption('0');
    await dialog.getByLabel('消息或指令').fill('unsent draft');
    await click(dialog, '独立对话');
    await dialog.getByLabel('目标成员').selectOption('');
    assert.equal(await dialog.getByLabel('消息或指令').inputValue(), '');
    assert.equal(await dialog.locator('.awb-confirm').count(), 0);
    await dialog.press('Escape');
    await click(bar, '@ 成员');
    await root.getByLabel('目标成员').selectOption('0');
    await root.getByLabel('消息或指令').fill('mock question');
    await click(root, '独立对话');
    const taskPath = `/api/tasks/${taskId}`;
    assert.equal(fixture.posted(`${taskPath}/agents`).length, 0);
    await click(root, '确认 · 独立对话');
    await root.getByText('mock-chat', { exact: true }).waitFor();

    assert.deepEqual(fixture.posted(`${taskPath}/agents`), [{
        expectedSequence: 12, confirmed: true, member: 0, action: 'chat', text: 'mock question',
    }]);

    await dialog.waitFor({ state: 'hidden' });
    await click(bar, '本地 Git');
    await click(root, '预览差异');
    await root.getByText('+mock-diff', { exact: true }).waitFor();
    await root.getByLabel('提交说明').fill('mock change');
    await click(root, '本地提交');
    await click(root.locator('.awb-confirm'), '取消');
    assert.equal(fixture.posted(`${taskPath}/git`).length, 1);
    await click(root, '本地提交');
    await click(root, '确认 · 本地提交');
    await root.getByText(/已提交 · mock-commit/).waitFor();
    await click(root, '回滚提交');
    await click(root, '确认 · 回滚提交');
    await root.getByText(/已回滚 · mock-revert/).waitFor();
    await click(dialog, '关闭');

    assert.deepEqual(fixture.posted(`${taskPath}/git`), [
        { action: 'diff', expectedSequence: 13, confirmed: true, message: '' },
        { action: 'commit', expectedSequence: 13, confirmed: true, message: 'mock change' },
        { action: 'revert', expectedSequence: 14, confirmed: true, message: '' },
    ]);
}

export async function checkAdvanced(page) {

    const fixture = new AdvancedFixture();
    const handler = fixture.handle.bind(fixture);
    const root = page.locator('.awb:visible').first();
    await page.route(endpoint, handler);

    try {
        await checkSettings(root, fixture);
        await checkProject(root, fixture);
        await checkTask(root, fixture);
    } finally {
        await page.unroute(endpoint, handler);
    }
}
