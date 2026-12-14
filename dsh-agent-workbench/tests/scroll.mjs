import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const pattern = '**/api/agent-workbench';
const logSelector = '.wb-messages[role="log"]';
const confirmation = '已核对全部入口，下一步检查任务切换时的滚动位置。';
const instructionTime = '2026-12-14T07:29:55.000Z';
const liveTime = '2026-12-14T07:30:01.000Z';

function binding(agentName) {

    const selection = { agentName, provider: 'local', model: agentName };
    const config = { id: agentName, name: agentName, models: [selection], resumeArgs: [] };
    return { agentId: agentName, config, verification: { ...selection, bPassed: true } };
}

function runningTask() {

    const content = '请检查任务记录的滚动行为，运行中也要能翻看之前的消息。';
    const createdAt = '2026-12-14T07:00:00.000Z';
    const events = [{ sequence: 1, kind: 'created', text: content, createdAt }];

    for (let index = 1; index <= 24; index += 1) {
        let text = `第 ${index} 组检查完成。长消息换行后，上一条回复仍然可见。`;

        if (index === 24) {
            text += '\n逐项确认重新连接、回到最新、手动翻阅时的可能状态。'.repeat(60);
        }

        events.push({
            text, kind: 'execution', sequence: index + 1,
            createdAt: new Date(Date.parse(createdAt) + (index * 60000)).toISOString(),
            messages: [{ role: 'agent', name: '代码审查', model: 'Codex', text }],
        });
    }

    const updatedAt = '2026-12-14T07:30:00.000Z';
    const messages = [
        { role: 'agent', name: '代码审查', text: `用例标识\n${'ScrollDuringLiveOutput'.repeat(12)}` },
        { role: 'user', text: '继续检查新消息到达时的表现。', createdAt: instructionTime },
        { role: 'system', text: '任务已继续。' },
        { role: 'dispatch', text: '请主办检查实时输出，审查员核对历史消息。' },
        { role: 'agent', name: '主办', model: 'Codex', text: '我会在向上滚动后追加消息，核对当前阅读位置。' },
    ];
    const sequence = events.length + 1;
    events.push({ messages, sequence, kind: 'execution', createdAt: updatedAt, text: '继续验证' });

    return {
        createdAt, updatedAt, content, events, sequence,
        bindings: [binding('主办'), binding('代码审查'), binding('文档审查'), binding('验收检查')],
        id: '24f0a7ea-1b7a-4e6b-81e3-58da2d611ca3', status: 'running', title: '任务记录滚动体验检查',
        execution: {
            stage: 'code', round: 1, message: '正在验证长对话中的实时更新', directory: 'C:/example',
            settings: { planReviewLimit: 3, codeReviewLimit: 3 },
            plan: '', result: '', changes: [], reviews: [], feedback: '', authorSession: '',
        },
    };
}

class ConversationServer {
    task = runningTask();

    preview = 0;

    progress = '读取历史记录';

    reminderMinutes = 0;

    async route(route) {

        const { action, path, taskId } = route.request().postDataJSON();

        if (action === 'select') {
            await route.fulfill({ json: {} });
        } else if (path === '/api/tasks') {
            await route.fulfill({ json: [this.task] });
        } else if (path === `/api/tasks/${this.task.id}`) {
            await route.fulfill({ json: this.task });
        } else if (action !== 'watch') {
            await route.fallback();
        } else if (taskId === this.task.id) {
            await delay(120);
            this.preview += 1;

            const { sequence } = this.task;
            const text = `${this.progress} · 第 ${this.preview} 次采样`;
            const timing = { startedAt: Date.parse(liveTime), reminderMinutes: this.reminderMinutes };
            const output = { sequence, busyAgentIds: ['主办'], entries: [{ name: '主办', text, timing }] };
            await route.fulfill({ json: { output, epoch: 'scroll', preview: this.preview, revision: sequence } });
        } else {
            await route.fallback();
        }
    }

    appendReply() {

        const sequence = this.task.sequence + 1;
        const createdAt = '2026-12-14T07:31:00.000Z';
        const messages = [{ role: 'agent', name: '代码审查', model: 'Codex', text: confirmation }];
        const event = { sequence, createdAt, messages, kind: 'execution', text: '完成入口检查' };
        this.task = { ...this.task, sequence, updatedAt: createdAt, events: [...this.task.events, event] };
    }
}

function atBottom(selector) {

    const log = document.querySelector(selector);
    return log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
}

function scrollPosition(log) {

    return log.scrollTop;
}

function readingLongMessage(log) {

    const rect = log.getBoundingClientRect();
    const item = document.elementFromPoint(rect.x + 130, rect.y + (rect.height / 2));
    const bubble = item.closest('.wb-bubble');
    let bLong = false;

    if (bubble) {
        bLong = bubble.clientHeight > log.clientHeight;
    }

    return bLong;
}

function scrolledDown({ selector, top }) {

    return document.querySelector(selector).scrollTop > top + 80;
}

function inspectWidth(log) {

    const errors = window.fixture.inspect();

    if (log.scrollWidth > log.clientWidth) {
        errors.push('任务记录横向溢出');
    }

    const strip = document.querySelector('.wb-member-strip');
    strip.scrollLeft = strip.scrollWidth;

    if (strip.scrollLeft === 0) {
        errors.push('窄屏未能横向滚动查看其余成员');
    }

    return errors;
}

async function checkMessageTimes(log, task) {

    assert.equal(await log.locator('li').count(), await log.locator('li time').count());

    const checks = [
        ['[data-role=user]', instructionTime],
        ['.wb-system-line', task.updatedAt],
        ['[data-role=dispatch]', task.updatedAt],
        ['[data-role=agent]', task.updatedAt],
        ['[data-role=live]', liveTime],
    ];

    for (const [selector, expected] of checks) {
        const time = log.locator(selector).last().locator('time');
        assert.equal(await time.getAttribute('datetime'), expected);
        assert.match(await time.innerText(), /\d{2}:\d{2}:\d{2}$/);
    }

    assert.equal(await log.locator('.wb-member-state').count(), 0);
}

async function readHistory(page, log, server) {

    const bottom = await log.evaluate(scrollPosition);
    await log.hover();
    await page.mouse.wheel(0, -720);
    const jump = page.locator('.wb-jump').filter({ hasText: '回到最新' });
    await jump.waitFor();
    const top = await log.evaluate(scrollPosition);
    assert.ok(top > 0, '向上翻看后仍应位于记录中段');
    assert.ok(top < bottom - 400, '向上滚动应显示较早的消息');
    assert.ok(await log.evaluate(readingLongMessage), '长消息应自然撑开，不能截留滚轮');
    const frame = await log.boundingBox();
    await page.mouse.move(frame.x + 130, frame.y + (frame.height / 2));

    server.progress = '正在核对实时输出\n已收到新的预览内容';
    await log.getByText('已收到新的预览内容').waitFor();
    assert.equal(await log.evaluate(scrollPosition), top, '实时输出改变了阅读位置');

    server.appendReply();
    await log.getByText(confirmation).waitFor();
    server.progress = '正在检查新消息后的阅读位置';
    await log.getByText(server.progress).waitFor();
    assert.equal(await log.evaluate(scrollPosition), top, '追加历史消息改变了阅读位置');

    await page.mouse.wheel(0, 240);
    await page.waitForFunction(scrolledDown, { selector: logSelector, top });
    await jump.click();
    await page.waitForFunction(atBottom, logSelector);
    await jump.waitFor({ state: 'hidden' });
}

export async function checkScroll(page) {

    const server = new ConversationServer();
    const handler = server.route.bind(server);
    await page.route(pattern, handler);

    try {
        await page.getByRole('button', { name: '刷新' }).click();
        await page.locator('.wb-row').filter({ hasText: server.task.title }).click();
        const log = page.locator(logSelector);
        await log.getByText(server.progress).waitFor();
        await log.locator('[data-role="user"]').getByText('继续检查新消息到达时的表现。').waitFor();
        await log.locator('[data-role="dispatch"]').getByText('请主办检查实时输出').waitFor();
        await log.locator('[data-role="agent"]').getByText('我会在向上滚动后追加消息').waitFor();
        await checkMessageTimes(log, server.task);
        const states = page.locator('.wb-member-strip .wb-member-state');
        assert.deepEqual(await states.allTextContents(), ['忙碌中', '空闲', '空闲', '空闲']);
        await page.waitForFunction(atBottom, logSelector);
        assert.ok(await log.evaluate(scrollPosition) > 900, '打开长任务时应显示最新消息');
        await page.screenshot({ path: '.test-data/task.png' });

        await readHistory(page, log, server);
        const previous = await log.evaluate(scrollPosition);
        server.progress = '继续验证实时更新\n正在切换到窄屏布局\n已准备好下一组检查';
        await log.getByText('已准备好下一组检查').waitFor();
        await page.waitForFunction(atBottom, logSelector);
        assert.ok(await log.evaluate(scrollPosition) > previous, '回到最新后应跟随增长的输出');

        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: '.test-data/task-mobile.png' });
        const reminder = log.getByText(/已连续 30 分钟无有效输出/);
        server.reminderMinutes = 30;
        await reminder.waitFor();
        assert.deepEqual(await log.evaluate(inspectWidth), []);
        server.reminderMinutes = 0;
        await reminder.waitFor({ state: 'detached' });
    } finally {
        await page.unroute(pattern, handler);
    }
}
