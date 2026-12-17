import assert from 'node:assert/strict';

const routePattern = '**/api/agent-workbench';

function fakeExecution() {

    return {
        stage: 'plan', round: 1, message: '模拟任务已启动', directory: '',
        settings: { planReviewLimit: 2, codeReviewLimit: 2 },
        plan: '验证计划草案', result: '', changes: [], reviews: [], feedback: '', authorSession: '',
    };
}

function verified(choice) {

    const config = { id: choice.id, name: 'Test', models: [choice], resumeArgs: [] };
    const verification = { ...choice, bPassed: true };

    return { config, verification, agentId: choice.model, bExecutor: choice.bExecutor };
}

class TaskServer {
    task;

    selected = '';

    writes = [];

    errors = [];

    bReject = false;

    async route(route) {

        const command = route.request().postDataJSON();

        try {
            if (command.action === 'select') {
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
                if (this.bReject) {
                    this.bReject = false;
                    await route.fulfill({ status: 409, json: { message: '模拟发送冲突' } });
                } else {
                    this.write(command);
                    await route.fulfill({ json: this.task });
                }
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
            assert.equal(data.choices.length, 3);
            assert.equal(data.choices[0].bExecutor, undefined);
            assert.equal(data.choices[1].bExecutor, true);
            assert.equal(data.choices[2].bExecutor, undefined);
            assert.deepEqual(data.choices, task.choices);
            assert.equal(data.title, '工作台模拟任务');
            assert.equal(data.content, '只测试工作台流程');
            task.status = 'running';
            task.bindings = task.choices.map(verified);
            task.execution = fakeExecution();
            this.writes.push('launch');
        } else if (path === `${base}/agents`) {
            const text = task.status === 'completed' ? '结果是什么？' : '当前进度\n如何？';
            assert.deepEqual(data, { action: 'lead', member: 0, confirmed: true, expectedSequence: task.sequence, text });
            task.events.push({
                sequence: task.sequence + 1, kind: 'agent_chat',
                messages: [{ role: 'user', text }, { role: 'dispatch', text: '已发送' }],
            });
            task.chattingAgentIds = ['test'];
            this.writes.push('lead');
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
        const call = {
            stage: 'plan', round: 1, repairRound: 0, duty: 'author', materialBytes: 612, startedAt: Date.now(),
            elapsedMs: 300, transport: 'cli', bDelta: false, bReused: false, inputTokens: 93,
        };
        const message = { role: 'agent', name: 'lead', text: '已保存的方案', calls: [call] };
        server.task = {
            ...server.task, execution, status: 'completed', sequence: 2, preparation: undefined,
            choices: [lead], chattingAgentIds: [binding.agentId],
            events: [{ sequence: 2, kind: 'completed', text: '', createdAt, messages: [message] }],
        };
        await refresh.click();
        const strip = page.locator('.wb-member-strip');
        await page.locator('.wb-task-status').filter({ hasText: '已完成' }).waitFor();
        await strip.getByText('忙碌中').waitFor();
        const usage = page.getByText('本次执行用量', { exact: true });
        await usage.click();
        const input = page.getByRole('row', { name: /^输入 Token/ });
        assert.deepEqual(await input.getByRole('cell').allTextContents(), ['93', '93']);
        await usage.click();

        server.task = { ...server.task, chattingAgentIds: [] };
        await refresh.click();
        await strip.getByText('空闲').waitFor();
        server.task = { ...server.task, bindings: [], sequence: 3 };
        await refresh.click();
        await page.getByText('暂无已验证的主 Agent，仅可添加本地备注。').waitFor();
        assert.equal(await page.getByRole('button', { name: '发给主 Agent' }).count(), 0);
        await page.getByRole('button', { name: '添加备注' }).waitFor();
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

class RoleServer extends TaskServer {
    catalogReads = 0;

    async route(route) {

        const command = route.request().postDataJSON();

        if (command.path === '/api/cli') {
            this.catalogReads += 1;
        }

        if (command.action === 'watch') {
            await new Promise(pauseWatch);
            await route.fulfill({ json: command.cursor });
        } else {
            await super.route(route);
        }
    }

    transition(path, data) {

        const { task } = this;
        const bExecutor = !task.bindings[1].bExecutor;
        assert.equal(path, `/api/tasks/${task.id}/agents`);
        assert.deepEqual(data, { action: 'role', member: 1, bExecutor, confirmed: true, expectedSequence: task.sequence });
        task.bindings[1].bExecutor = bExecutor;
        this.writes.push(bExecutor);
    }
}

async function switchRole(page, server, target, notice) {

    const dialog = page.getByRole('dialog', { name: '角色/模型管理' });
    const before = server.catalogReads;
    const count = server.writes.length;
    await page.getByRole('button', { name: '角色/模型管理' }).click();
    const action = dialog.getByLabel('成员操作');
    assert.equal(await action.inputValue(), 'role');
    assert.equal(await dialog.locator('select[name=model]').count(), 0);
    assert.equal(await dialog.locator('option[value="0"]').isDisabled(), true);
    await dialog.getByLabel('目标成员').selectOption('1');
    await dialog.getByText(notice).waitFor();

    if (server.task.status === 'ready') {
        assert.deepEqual(await action.locator('option').allTextContents(), ['修改角色']);
    } else {
        assert.deepEqual(await action.locator('option').allTextContents(), ['修改角色', '替换模型', '移除成员']);
        await dialog.getByText(/任务不会自动继续/).waitFor();
    }

    const label = '改为' + target;
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await dialog.locator('.awb-confirm').getByText(new RegExp('worker.*→ ' + target)).waitFor();
    assert.equal(server.writes.length, count);
    assert.equal(server.catalogReads, before);
    await dialog.getByRole('button', { name: '确认 · ' + label }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.wb-member-strip').getByText(target + ' 1 · worker').waitFor();
    assert.equal(await page.getByLabel('向主 Agent 提问').inputValue(), '保留这段文字');
}

export async function checkRoleManagement(page) {

    const server = new RoleServer();
    const handler = server.route.bind(server);
    const lead = { id: 'unit', revision: 1, provider: 'mock', model: 'test' };
    const choices = [lead, { ...lead, model: 'worker' }];
    const createdAt = new Date().toISOString();
    server.task = {
        choices, createdAt, updatedAt: createdAt, bindings: choices.map(verified), status: 'ready',
        id: 'ddeee29c-2db1-48cc-b477-e5b7a7c74465', sequence: 1, title: '修改角色测试',
        content: '检查成员角色', events: [],
    };
    await page.route(routePattern, handler);

    try {
        const refresh = page.getByRole('button', { name: '刷新', exact: true });
        await refresh.click();
        await page.locator('.wb-row').filter({ hasText: server.task.title }).click();
        await page.getByLabel('向主 Agent 提问').fill('保留这段文字');
        await switchRole(page, server, '执行', /下次启动按新角色分工/);
        assert.equal(server.task.status, 'ready');
        assert.equal(await page.getByRole('button', { name: '下达指令' }).count(), 0);

        const execution = { ...fakeExecution(), stage: 'code_review' };
        server.task = { ...server.task, execution, sequence: 3, status: 'awaiting_review' };
        await refresh.click();
        await page.getByRole('button', { name: '人工采纳' }).waitFor();
        await switchRole(page, server, '复审', /本轮执行将重新分工/);
        assert.deepEqual(server.writes, [true, false]);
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

class PluginServer extends TaskServer {
    probes = 0;

    async route(route) {

        const command = route.request().postDataJSON();

        if (command.path === '/api/health') {
            this.probes += 1;

            if (this.probes === 1) {
                await route.fulfill({ status: 503, json: { code: 'bridgeUnavailable' } });
            } else {
                await route.fulfill({ json: { version: 1 } });
            }
        } else {
            await super.route(route);
        }
    }
}

export async function checkPlugin(page) {

    const server = new PluginServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        await page.setViewportSize({ width: 360, height: 720 });
        await page.evaluate(showSession);
        const controls = page.locator('.wb-header .wb-connection');
        const offline = controls.locator('[data-online=false][title="插件不可用"]');
        await offline.waitFor();
        await controls.getByRole('button', { name: '重新连接' }).click();
        await controls.locator('[data-online=true][title="DSH 已就绪"]').waitFor();
        assert.equal(server.probes, 2);
        assert.equal(await controls.getByRole('button', { name: /启动本地服务|重启本地服务/ }).count(), 0);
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

async function chooseRoles(scope) {

    const picker = scope.getByLabel('添加模型…');
    await picker.selectOption({ index: 1 });
    await picker.selectOption({ index: 2 });
    const role = scope.getByLabel('成员角色 2');
    assert.equal(await role.inputValue(), 'reviewer');
    await role.selectOption('executor');
    await scope.getByText(/没有复审成员/).first().waitFor();
    await scope.getByTitle('上移').nth(1).click();
    await scope.getByTitle('下移').first().click();
    assert.equal(await role.inputValue(), 'reviewer');
    await role.selectOption('executor');
    await picker.selectOption({ index: 3 });
}

async function checkLead(scope, server) {

    const input = scope.getByLabel('向主 Agent 提问');
    await input.fill('当前进度');
    await input.press('Shift+Enter');
    await input.pressSequentially('如何？');
    server.bReject = true;
    await input.press('Enter');
    await scope.getByRole('alert').filter({ hasText: '模拟发送冲突' }).waitFor();
    assert.equal(await input.inputValue(), '当前进度\n如何？');
    await input.press('Enter');
    await scope.getByRole('log').getByText('当前进度 如何？').waitFor();
    await scope.getByText('正在等待主 Agent 回复…').waitFor();
    await input.fill('临时输入');
    assert.equal(await scope.getByRole('button', { name: '发给主 Agent' }).isDisabled(), true);
    assert.equal(await scope.getByRole('button', { name: '添加备注' }).count(), 0);
    assert.deepEqual(server.writes, ['launch', 'lead']);

    const { task } = server;
    task.sequence += 1;
    task.chattingAgentIds = [];
    task.events.push({
        sequence: task.sequence, kind: 'agent_chat',
        messages: [{ role: 'agent', name: 'Test', text: '正在制定方案' }],
    });
    await scope.getByRole('button', { name: '刷新', exact: true }).click();
    await scope.getByRole('log').getByText('正在制定方案').waitFor();
    assert.equal(await input.inputValue(), '临时输入');
}

export async function checkWorkspace(page) {

    const server = new TaskServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        const scope = page.locator('.awb:visible').last();
        await scope.getByLabel('任务标题').fill('工作台模拟任务');
        await scope.getByLabel('任务需求').fill('只测试工作台流程');
        await chooseRoles(scope);
        await scope.getByText('草稿已保存', { exact: true }).waitFor();
        await scope.getByRole('button', { name: '核对执行范围' }).click();
        await scope.getByRole('dialog').getByText('主 Agent · Test · mock / test', { exact: true }).waitFor();
        await scope.getByRole('dialog').getByText('执行 · Test · mock / worker', { exact: true }).waitFor();
        await scope.getByRole('dialog').getByText('复审 · Test · mock / review', { exact: true }).waitFor();
        assert.deepEqual(server.writes, []);
        assert.equal(server.selected, server.task.id);
        await scope.getByRole('dialog').getByRole('button', { name: '确认执行' }).click();

        const details = scope.locator('.wb-form');
        await details.locator('.wb-member-strip').getByText('执行 1 · worker').waitFor();
        await details.getByRole('button', { name: '@ 成员' }).click();
        const targets = details.locator('.wb-agent-dialog select[name=member] option');
        assert.match(await targets.nth(2).textContent(), /^执行 1 · /);
        assert.match(await targets.nth(3).textContent(), /^复审 2 · /);
        await details.locator('.wb-agent-dialog').press('Escape');
        await checkLead(scope, server);
        await details.getByLabel('向主 Agent 提问').fill('补充验证条件');
        await details.getByRole('button', { name: '追加指令', exact: true }).click();
        await details.getByText('已收到补充指令').waitFor();
        assert.equal(await scope.getByRole('button', { name: '重启本地服务' }).count(), 0);
        await confirm(details, '中断任务');
        await confirm(details, '继续执行');
        await details.getByText('请补充验证').waitFor();
        await details.getByLabel('向主 Agent 提问').fill('补充边界条件');
        await details.getByRole('button', { name: '退回修改', exact: true }).click();
        await details.getByText('新的模拟成果').waitFor();
        await details.locator('summary').filter({ hasText: 'example.txt' }).click();
        await details.getByText('new value').waitFor();
        await confirm(details, '人工采纳');
        await scope.locator('.wb-task-status[data-status=completed]').waitFor();
        await details.getByLabel('向主 Agent 提问').fill('结果是什么？');
        await details.getByRole('button', { name: '发给主 Agent' }).click();
        await details.getByRole('log').getByText('结果是什么？').waitFor();

        await scope.getByRole('button', { name: /新建任务/ }).click();
        await scope.getByLabel('任务标题').waitFor();
        await scope.locator('.wb-row').filter({ hasText: '工作台模拟任务' }).click();
        await details.getByText('新的模拟成果').waitFor();
        assert.deepEqual(server.writes, ['launch', 'lead', 'instruct', 'interrupt', 'resume', 'revise', 'accept', 'lead']);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

function showShortcut() {

    window.fixture.show('conversation.input.left', 'session-draft');
}

function showConfiguration() {

    window.fixture.show('plugins.bundle.config');
}

class ContextServer extends TaskServer {
    requests = [];

    drafts = [];

    async route(route) {

        const command = route.request().postDataJSON();
        const { action, method } = command;
        let response;

        if (action === 'chat') {
            response = {
                messages: [{ role: 'user', text: '可公开的需求' }, { role: 'assistant', text: '不应进入草稿' }],
                summary: '可编辑摘要',
            };
        } else if (action === 'share') {
            response = { id: 'shared-id' };
        } else if (action === 'memorySearch') {
            response = { text: '待审核的记忆' };
        } else if (action === 'memorySave') {
            response = { text: '记忆已保存' };
        } else if (action === 'memoryConfig') {
            response = { root: command.path };
        } else if (action === 'import') {
            response = { count: 2 };
        }

        if (response) {
            this.requests.push(command);
            await route.fulfill({ json: response });
        } else {
            if (method === 'PUT') {
                this.drafts.push(command);
            }

            await super.route(route);
        }
    }
}

async function checkChatPreview(page, server) {

    await page.setViewportSize({ width: 380, height: 740 });
    await page.evaluate(showShortcut);
    await page.getByRole('button', { name: '多 Agent 协作' }).click();
    const chat = page.getByRole('button', { name: '从会话创建草稿' });
    await chat.waitFor();
    assert.deepEqual(server.requests, []);
    await chat.click();
    const popup = page.getByRole('dialog');
    await popup.getByText(/dsh-context/).waitFor();
    const preview = popup.getByLabel('编辑所选内容或填写摘要');
    const create = popup.getByRole('button', { name: '确认创建新草稿' });
    await popup.getByRole('button', { name: '预览本地摘要（最近最多 6 条消息的摘录）' }).waitFor();
    assert.deepEqual(server.requests, [{ action: 'chat', sessionId: 'session-draft' }]);
    assert.equal(await create.isDisabled(), true);
    await popup.getByRole('button', { name: '预览本地摘要（最近最多 6 条消息的摘录）' }).click();
    assert.equal(await preview.inputValue(), '可编辑摘要');
    await popup.press('Escape');
    assert.deepEqual(server.drafts, []);

    await chat.click();
    await popup.getByRole('button', { name: /可公开的需求/ }).click();
    assert.equal(await preview.inputValue(), '可公开的需求');
    await preview.fill('已核对的需求');
    assert.deepEqual(server.drafts, []);
    await create.click();
    await page.getByText('草稿已保存', { exact: true }).waitFor();
    assert.equal(server.drafts.length, 1);
    assert.equal(server.drafts[0].data.content, '已核对的需求');
    assert.equal(server.selected, server.task.id);
    assert.deepEqual(server.writes, []);
}

async function checkMemoryPreview(page, server) {

    await page.getByText('记忆 · dsh-memory', { exact: true }).click();
    await page.getByLabel('记忆关键词').fill('测试');
    await page.getByRole('button', { name: '搜索记忆' }).click();
    await page.getByText(/允许主办及团队/).waitFor();
    const text = page.getByLabel('预览并编辑记忆');
    await page.getByRole('button', { name: '写入记忆' }).waitFor();
    assert.equal(await text.inputValue(), '待审核的记忆');
    assert.equal(server.drafts.length, 1);
    assert.deepEqual(server.requests.at(-1), { action: 'memorySearch', data: { query: '测试', directory: '' } });
    await text.fill('仅共享这一句');
    await page.getByRole('button', { name: '确认加入需求' }).click();
    await page.getByText('草稿已保存', { exact: true }).waitFor();
    assert.equal(server.drafts.length, 2);
    assert.equal(server.task.content, '已核对的需求\n\n仅共享这一句');
    await text.fill('允许写入');
    await page.getByRole('button', { name: '写入记忆' }).click();
    assert.equal(server.requests.length, 3);
    await text.fill('修订后写入');
    assert.equal(await page.getByRole('button', { name: '确认 · 写入记忆' }).count(), 0);
    await page.getByRole('button', { name: '写入记忆' }).click();
    await page.getByRole('button', { name: '确认 · 写入记忆' }).click();
    await page.getByText('记忆已保存').waitFor();
    assert.deepEqual(server.requests.at(-1), {
        action: 'memorySave', data: { content: '修订后写入', directory: '', confirmed: true },
    });
    assert.deepEqual(server.writes, []);
}

async function checkImport(page, server) {

    await page.evaluate(showConfiguration);
    await page.getByLabel('@haitang/dsh-memory 插件目录').fill('C:/plugins/memory');
    await page.getByRole('button', { name: '设置记忆目录' }).click();
    await page.getByRole('button', { name: '确认 · 设置记忆目录' }).click();
    await page.getByRole('status').waitFor();
    assert.deepEqual(server.requests.at(-1), {
        action: 'memoryConfig', path: 'C:/plugins/memory', data: { confirmed: true },
    });
    await page.getByLabel('旧版 Saved 目录').fill('C:/legacy/Saved');
    const start = page.getByRole('button', { name: '导入旧数据', exact: true });
    await start.click();
    assert.equal(server.requests.length, 5);
    await page.getByRole('button', { name: '确认 · 导入旧数据' }).click();
    await page.getByText(/2 个任务已导入/).waitFor();
    assert.equal(await start.isDisabled(), true);
    assert.deepEqual(server.requests.at(-1), { action: 'import', path: 'C:/legacy/Saved', data: { confirmed: true } });
}

export async function checkContext(page) {

    const server = new ContextServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);

    try {
        await checkChatPreview(page, server);
        await checkMemoryPreview(page, server);
        await checkImport(page, server);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}

function observeResult() {

    window.fixture.observe('session-draft');
}

function isReady() {

    return window.fixture.resultReady();
}

function openResult() {

    return window.fixture.openActivity();
}

function addViews() {

    window.fixture.registerNative('session-draft');
}

export async function checkNativeViews(page) {

    const server = new ContextServer();
    const handler = server.route.bind(server);
    await page.route(routePattern, handler);
    const createdAt = new Date().toISOString();
    const choices = [{ id: 'unit', revision: 1, provider: 'mock', model: 'test' }];
    server.task = {
        id: '368f8af6-7e25-4b20-8269-5656ca037957', title: '已交付任务', content: '测试原生入口',
        createdAt, updatedAt: createdAt, sequence: 3, status: 'completed', choices, bindings: choices.map(verified),
        execution: { ...fakeExecution(), stage: 'done', result: '可查看成果' }, events: [],
    };
    server.selected = server.task.id;

    try {
        await page.evaluate(observeResult);
        await page.waitForFunction(isReady);
        assert.deepEqual(await page.evaluate(openResult), { text: '已交付任务 · 查看成果', action: 'goto' });
        await page.getByText('可查看成果', { exact: true }).waitFor();
        const sync = page.getByRole('button', { name: '同步到共享任务' });
        await sync.click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText(/不触发模型/).waitFor();
        await dialog.press('Escape');
        assert.deepEqual(server.requests, []);
        await sync.click();
        await dialog.getByRole('button', { name: '确认同步' }).click();
        await dialog.getByText(/已同步到共享任务/).waitFor();
        assert.deepEqual(server.requests, [{
            action: 'share', sessionId: 'session-draft', taskId: server.task.id, data: { confirmed: true },
        }]);
        await dialog.press('Escape');
        await page.evaluate(addViews);
        await page.getByRole('button', { name: '协作成员' }).click();
        await dialog.getByRole('button', { name: '查看上下文' }).click();
        assert.equal(await page.locator('body').getAttribute('data-opened'), 'session-draft/context');
        await dialog.getByRole('button', { name: '查看 DSH 团队' }).click();
        await page.locator('body[data-opened="session-draft/fleet"]').waitFor();
        await dialog.press('Escape');
        assert.deepEqual(server.writes, []);
        assert.deepEqual(server.errors, []);
    } finally {
        await page.unroute(routePattern, handler);
    }
}
