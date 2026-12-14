import assert from 'node:assert/strict';

const routePattern = '**/api/agent-workbench';

function fakeExecution() {

    return {
        stage: 'plan', round: 1, message: '模拟任务已启动', directory: '',
        settings: { planReviewLimit: 2, codeReviewLimit: 2 },
        plan: '验证计划草案', result: '', changes: [], reviews: [], feedback: '', authorSession: '',
    };
}

class TaskServer {
    task;

    selected = '';

    writes = [];

    errors = [];

    restarts = [];

    async route(route) {

        const command = route.request().postDataJSON();

        try {
            if (command.action === 'restart') {
                this.restarts.push(command);
                await route.fulfill({ json: {} });
            } else if (command.action === 'select') {
                this.selected = command.taskId;
                await route.fulfill({ json: {} });
            } else if (command.action === 'links') {
                const ids = this.selected ? [this.selected] : [];
                await route.fulfill({ json: { ids, selected: this.selected } });
            } else if (command.action === 'watch') {
                await new Promise(pauseWatch);
                await route.fulfill({ json: { epoch: 'simulation', revision: 1, preview: 1 } });
            } else if (command.action !== 'request') {
                await route.fallback();
            } else if (command.method !== 'GET') {
                this.write(command);
                await route.fulfill({ json: this.task });
            } else if (command.path === '/api/tasks') {
                await route.fulfill({ json: this.task ? [this.task] : [] });
            } else if (command.path.startsWith('/api/tasks/')) {
                assert.equal(command.path, `/api/tasks/${this.task.id}`);
                await route.fulfill({ json: this.task });
            } else {
                await route.fallback();
            }
        } catch (error) {
            this.errors.push(String(error));
            await route.fulfill({ status: 409, json: { message: String(error) } });
        }
    }

    write({ path, method, data }) {

        const sequence = this.task ? this.task.sequence : 0;
        assert.equal(data.expectedSequence, sequence);

        if (path.startsWith('/api/drafts/')) {
            assert.equal(method, 'PUT');
            const id = path.slice('/api/drafts/'.length);
            const now = new Date().toISOString();

            this.task = {
                id, createdAt: now, updatedAt: now, status: 'draft', events: [],
                title: data.title, content: data.content, choices: data.choices,
            };
        } else {
            assert.equal(method, 'POST');
            this.transition(path, data);
        }

        this.task.sequence = sequence + 1;
    }

    transition(path, data) {

        const task = this.task;
        const base = `/api/tasks/${task.id}`;

        if (path === '/api/tasks') {
            assert.equal(data.draftId, task.id);
            assert.equal(data.bExecute, true);
            assert.equal(data.directory, '');
            assert.equal(data.choices.length, 1);
            assert.deepEqual(data.choices, task.choices);
            assert.equal(data.title, '工作台模拟任务');
            assert.equal(data.content, '只测试工作台流程');
            task.status = 'running';
            task.execution = fakeExecution();
            this.writes.push('launch');
        } else if (path === `${base}/interrupt`) {
            assert.equal(data.confirmed, true);
            task.status = 'execution_interrupted';
            this.writes.push('interrupt');
        } else if (path === `${base}/instruct`) {
            assert.equal(data.text, '补充验证条件');
            task.execution.message = '已收到补充指令';
            this.writes.push('instruct');
        } else {
            assert.equal(path, `${base}/execute`);
            this.review(data);
        }
    }

    review({ action, feedback }) {

        const { execution } = this.task;

        if (action === 'resume') {
            this.task.status = 'awaiting_review';
            execution.stage = 'plan_review';
            execution.reviews = [{ reviewer: 'Reviewer', verdict: 'revise', reason: '请补充验证' }];
        } else if (action === 'revise') {
            assert.equal(feedback, '补充边界条件');
            execution.stage = 'code_review';
            execution.result = '新的模拟成果';
            execution.changes = [{ path: 'example.txt', before: 'old value', after: 'new value' }];
        } else {
            assert.equal(action, 'accept');
            execution.stage = 'done';
            this.task.status = 'completed';
        }

        this.writes.push(action);
    }
}

function pauseWatch(resolve) {

    setTimeout(resolve, 250);
}

export async function checkMemberRefresh(page) {

    const server = new TaskServer();
    const handler = server.route.bind(server);
    const lead = { id: 'local', revision: 1, provider: 'mock', model: 'lead' };
    const choices = [lead, { ...lead, model: 'checking' }, { ...lead, model: 'queued' }];
    const config = { id: lead.id, name: 'Local', models: choices, resumeArgs: [] };
    const binding = { agentId: 'lead-id', config, verification: { ...lead, bPassed: true } };
    const createdAt = new Date().toISOString();
    server.task = {
        choices, createdAt, updatedAt: createdAt, bindings: [binding], status: 'preparing',
        id: '66f4ad5d-e833-479d-a249-b20c70ec0251', sequence: 1, title: '成员刷新测试',
        content: '检查成员状态', events: [], preparation: { completed: 1, total: 3, message: '验证中' },
    };
    await page.route(routePattern, handler);

    try {
        const refresh = page.getByRole('button', { name: '刷新', exact: true });
        await refresh.click();
        await page.locator('.wb-row').filter({ hasText: server.task.title }).click();
        const team = page.getByRole('button', { name: '协作成员' });
        assert.equal((await team.textContent()).trim(), '3');
        await team.click();
        const popup = page.getByRole('dialog');
        await popup.getByText('mock / queued').waitFor();
        assert.deepEqual(await popup.locator('.wb-member-state').allTextContents(), ['空闲', '忙碌中', '空闲']);
        await popup.press('Escape');

        const execution = { ...fakeExecution(), stage: 'done' };
        server.task = {
            ...server.task, execution, status: 'completed', sequence: 2, preparation: undefined,
            choices: [lead], chattingAgentIds: [binding.agentId],
        };
        await refresh.click();
        const strip = page.locator('.wb-member-strip');
        await page.locator('.wb-task-status').filter({ hasText: '已完成' }).waitFor();
        await strip.getByText('忙碌中').waitFor();

        server.task = { ...server.task, chattingAgentIds: [] };
        await page.getByRole('button', { name: '重启本地服务' }).click();
        await page.getByRole('button', { name: '确认重启' }).click();
        await strip.getByText('空闲').waitFor();
        assert.equal(server.restarts.length, 1);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

class DraftServer extends TaskServer {
    original;

    saves = 0;

    async route(route) {

        const command = route.request().postDataJSON();

        if (command.method !== 'PUT') {
            await super.route(route);
        } else {
            this.saves += 1;

            if (this.saves === 1) {
                this.write(command);
                await route.fulfill({ status: 503, json: { message: '模拟保存后连接中断' } });
            } else if (this.saves === 2) {
                this.task = { ...this.task, title: '网页上的新标题', sequence: 2 };
                this.original = this.task;
                await route.fulfill({ status: 409, json: { message: '网页已更新草稿' } });
            } else {
                this.task = undefined;
                await super.route(route);
            }
        }
    }
}

function showSession() {

    window.fixture.show('conversation.view', 'session-draft');
}

class ServiceServer extends TaskServer {
    starts = 0;

    probes = 0;

    async route(route) {

        const command = route.request().postDataJSON();

        if (command.action === 'start') {
            this.starts += 1;
            await route.fulfill({ json: {} });
        } else if (command.action === 'restart') {
            this.restarts.push(command);
            await route.fulfill({ status: 409, json: { code: 'bridgeRestartUnsupported' } });
        } else if (command.path === '/api/health') {
            this.probes += 1;

            if (this.starts === 0) {
                await route.fulfill({ status: 503, json: { code: 'bridgeOffline' } });
            } else {
                await route.fulfill({ json: { version: 1 } });
            }
        } else {
            await super.route(route);
        }
    }
}

export async function checkService(page) {

    const server = new ServiceServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        await page.setViewportSize({ width: 360, height: 720 });
        await page.evaluate(showSession);
        const controls = page.locator('.wb-header .wb-connection');
        const offline = controls.locator('[data-online=false][title="本地服务不可用"]');
        await offline.waitFor();
        await controls.getByRole('button', { name: '重新连接' }).click();
        await offline.waitFor();
        assert.equal(server.starts, 0);
        assert.equal(server.probes, 2);
        await controls.getByRole('button', { name: '启动本地服务' }).click();
        const restart = controls.getByRole('button', { name: '重启本地服务' });
        await restart.click();
        assert.equal(server.starts, 1);
        const dialog = page.getByRole('dialog', { name: '重启本地服务' });
        await dialog.getByText(/所有工作台窗口/).waitFor();
        await dialog.getByRole('button', { name: '取消' }).click();
        assert.deepEqual(server.restarts, []);

        await restart.click();
        await dialog.getByRole('button', { name: '确认重启' }).click();
        await controls.locator('[data-online=true]').waitFor();
        await page.getByRole('alert').filter({ hasText: '请更新工作台' }).waitFor();
        assert.deepEqual(server.restarts, [{ action: 'restart', data: { confirmed: true } }]);
        assert.equal(server.probes, 4);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

export async function checkDraftConflict(page) {

    const server = new DraftServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        await page.evaluate(showSession);
        await page.getByText('本会话任务', { exact: true }).waitFor();
        const title = page.getByLabel('任务标题');
        await title.fill('初始标题');
        const saved = page.getByText('草稿已保存', { exact: true });
        await saved.waitFor();
        assert.equal(server.saves, 1);
        await title.fill('本地标题');
        await page.getByText('网页已更新草稿').waitFor();
        await page.getByRole('button', { name: '刷新' }).click();
        await page.locator('.wb-row').filter({ hasText: '网页上的新标题' }).waitFor();
        await page.getByRole('button', { name: '重启本地服务' }).click();
        await page.getByRole('button', { name: '确认重启' }).click();
        await page.locator('.wb-connection [data-online=true]').waitFor();
        assert.deepEqual(server.restarts, [{ action: 'restart', data: { confirmed: true } }]);
        assert.equal(await title.inputValue(), '本地标题');
        await page.getByLabel('任务需求').fill('需要保留的本地修改');
        await page.getByRole('button', { name: '另存为新草稿' }).click();
        await saved.waitFor();
        assert.equal(server.saves, 3);
        assert.notEqual(server.original.id, server.task.id);
        assert.equal(server.original.title, '网页上的新标题');
        assert.equal(server.task.title, '本地标题');
        assert.equal(server.task.content, '需要保留的本地修改');
        assert.equal(server.task.id, server.selected);
        assert.deepEqual(server.writes, []);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

async function confirm(scope, name) {

    await scope.getByRole('button', { name, exact: true }).click();
    await scope.getByRole('button', { name: `确认 · ${name}`, exact: true }).click();
}

export async function checkWorkspace(page) {

    const server = new TaskServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        const scope = page.locator('.awb:visible').last();
        await scope.getByLabel('任务标题').fill('工作台模拟任务');
        await scope.getByLabel('任务需求').fill('只测试工作台流程');
        await scope.getByLabel('添加模型…').selectOption({ index: 1 });
        await scope.getByText('草稿已保存', { exact: true }).waitFor();
        await scope.getByRole('button', { name: '核对执行范围' }).click();
        await scope.getByRole('dialog').getByText('主办 · Test · mock / test', { exact: true }).waitFor();
        assert.deepEqual(server.writes, []);
        assert.equal(server.selected, server.task.id);
        await scope.getByRole('dialog').getByRole('button', { name: '确认执行' }).click();

        const details = scope.locator('.wb-form');
        await details.getByLabel('追加指令').fill('补充验证条件');
        await details.getByRole('button', { name: '追加指令', exact: true }).click();
        await details.getByText('已收到补充指令').waitFor();
        const restart = scope.getByRole('button', { name: '重启本地服务' });
        await scope.locator('button[title*="有任务正在执行或验证"]').waitFor();
        assert.equal(await restart.isDisabled(), true);
        await confirm(details, '中断任务');
        await confirm(details, '继续执行');
        await details.getByText('请补充验证').waitFor();
        await details.getByLabel('填写修改意见').fill('补充边界条件');
        await details.getByRole('button', { name: '退回修改', exact: true }).click();
        await details.getByText('新的模拟成果').waitFor();
        await details.locator('summary').filter({ hasText: 'example.txt' }).click();
        await details.getByText('new value').waitFor();
        await confirm(details, '人工采纳');
        await scope.locator('.wb-task-status[data-status=completed]').waitFor();

        await scope.getByRole('button', { name: /新建任务/ }).click();
        await scope.getByLabel('任务标题').waitFor();
        await scope.locator('.wb-row').filter({ hasText: '工作台模拟任务' }).click();
        await details.getByText('新的模拟成果').waitFor();
        assert.deepEqual(server.writes, ['launch', 'instruct', 'interrupt', 'resume', 'revise', 'accept']);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}
