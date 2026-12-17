import assert from 'node:assert/strict';

const endpoint = '**/api/agent-workbench';
const id = 'baa47801-6f8c-4381-b27f-24e492de260c';
const title = 'EvolveGame';
const failure = '模型调用超时，连续 10 分钟没有收到有效输出。';
const content = '检查装备成长流程，在开始执行前复审方案和验收条件。';

function binding(name, model) {

    const selection = { provider: 'local', model };
    const config = { name, models: [selection], resumeArgs: ['--resume', '{session}'] };
    return { config, verification: { ...selection, bPassed: true } };
}

function taskHistory() {

    const entries = [
        [{ role: 'user', text: content }],
        [{ role: 'dispatch', text: '方案复审 · 第 3 轮 · 待复审 · 规则审查' }],
        [{
            role: 'agent', name: '规则审查', stage: '方案复审', round: 3, model: 'Review',
            sessionId: 'review-demo-03',
            text: '方案已覆盖装备强化、材料消耗和失败回退。复审时还需核对两个边界。\n\n1. 材料不足时保留原装备等级，避免重复扣除。\n2. 达到最高等级后关闭强化入口，重新打开界面时仍应显示正确的等级。'
        }],
        [{ role: 'system', text: '方案复审达到上限，请确认采纳或补充意见。' }],
        [{ role: 'user', text: '采纳第 3 轮方案复审的候选版本。' }],
        [{ role: 'dispatch', text: '执行方案 · 第 1 轮 · 主办 · 开发助手' }],
        [{ role: 'system', text: failure }],
    ];
    const events = [];

    for (const [index, messages] of entries.entries()) {
        const elapsed = index === 6 ? 0 : 600000 + ((5 - index) * 60000);
        const createdAt = new Date(Date.now() - elapsed).toISOString();
        events.push({ sequence: index + 1, createdAt, kind: index ? 'execution' : 'created', text: '', messages });
    }

    return events;
}

class RecoveryServer {
    notes = [];

    task = {
        id, title, content, status: 'execution_failed', sequence: 7, events: taskHistory(),
        preview: failure, updatedAt: new Date().toISOString(),
        bindings: [{ ...binding('开发助手', 'Code'), agentId: 'developer' }, binding('规则审查', 'Review')],
        execution: {
            stage: 'code', round: 1, message: failure, directory: 'E:\\Projects\\EvolveGame',
            failedAgentIds: ['developer'],
            authorSession: 'code-demo-01', changes: [], reviews: [], plan: '先检查强化入口，再核实回退条件。',
        },
    };

    async respond(route) {

        const { action, path, method, data } = route.request().postDataJSON();

        if (action === 'select') {
            await route.fulfill({ json: {} });
        } else if (path === '/api/tasks') {
            const other = {
                id: '2a271718-c82f-4b40-953e-79b07096cf44', title: '场景资源检查', status: 'running',
                preview: '成员复审 · 第 1 轮', updatedAt: new Date().toISOString(),
            };
            await route.fulfill({ json: [this.task, other] });
        } else if (path === '/api/tasks/' + id) {
            await route.fulfill({ json: this.task });
        } else if (path === '/api/tasks/' + id + '/notes') {
            assert.equal(method, 'POST');
            assert.equal(data.expectedSequence, this.task.sequence);
            this.notes.push(data.text);
            this.task.sequence += 1;
            this.task.events.push({
                sequence: this.task.sequence, kind: 'note', text: data.text, createdAt: new Date().toISOString(),
            });
            await route.fulfill({ json: this.task });
        } else {
            await route.fallback();
        }
    }
}

function inspectFrame() {

    const field = document.querySelector('.wb-composer').getBoundingClientRect();
    const log = document.querySelector('.wb-messages').getBoundingClientRect();
    return { bReachable: field.bottom <= innerHeight, bReadable: log.height > 70 };
}

export async function checkRecovery(page) {

    const server = new RecoveryServer();
    const route = server.respond.bind(server);
    await page.route(endpoint, route);

    try {
        await page.setViewportSize({ width: 1560, height: 1190 });
        await page.getByRole('button', { name: '刷新' }).click();
        await page.locator('.wb-row').filter({ hasText: title }).click();
        await page.getByRole('button', { name: '用新会话重试' }).waitFor();
        await page.getByRole('button', { name: '继续执行' }).waitFor();
        await page.getByRole('button', { name: '角色/模型管理' }).waitFor();
        const states = page.locator('.wb-member-strip .wb-member-state');
        assert.deepEqual(await states.allTextContents(), ['异常', '空闲']);
        await page.screenshot({ path: '.test-data/recovery.png', animations: 'disabled' });
        await page.getByRole('button', { name: '协作成员' }).click();
        const popup = page.getByRole('dialog');
        await popup.getByText(/开发助手/).waitFor();
        assert.deepEqual(await popup.locator('.wb-member-state').allTextContents(), ['异常', '空闲']);
        await popup.press('Escape');
        await page.getByRole('button', { name: '任务需求' }).click();
        await popup.getByText(content).waitFor();
        await popup.press('Escape');

        await page.getByRole('button', { name: '工作流设置' }).click();
        await popup.getByLabel('方案复审上限').waitFor();
        await popup.press('Escape');
        await page.getByRole('button', { name: 'CLI 管理' }).click();
        await popup.getByRole('button', { name: '扫描本机' }).waitFor();
        await popup.press('Escape');
        await page.setViewportSize({ width: 390, height: 680 });
        assert.deepEqual(await page.evaluate(inspectFrame), { bReachable: true, bReadable: true });
        await page.screenshot({ path: '.test-data/recovery-mobile.png' });
        await page.getByRole('button', { name: '切换任务列表' }).click();
        await page.locator('.wb-sidebar').waitFor();
        await page.locator('.wb-close-list').click();
        await page.locator('.wb-sidebar').waitFor({ state: 'hidden' });

        const input = page.getByLabel('向主 Agent 提问');
        await input.fill('先保留成果');
        await input.press('Shift+Enter');
        await input.pressSequentially('hello');
        assert.deepEqual(server.notes, []);
        await page.getByRole('button', { name: '添加备注' }).click();
        await page.getByRole('log').getByText('先保留成果 hello').waitFor();
        await page.getByRole('log').getByText('本地备注').waitFor();
        assert.deepEqual(server.notes, ['先保留成果\nhello']);
    } finally {
        await page.unroute(endpoint, route);
    }
}
