import { cliCapabilities, codexEfforts, type CliConfig, type CliModel, type CliOptions, type CliTemplate } from '../../shared/cli.js';
import { Problem } from '../problem.js';
import { cliTemplates } from './templates.js';

// 草稿仅校验字段，不依赖可变的本机 CLI 配置。
export function readOptions(data: Record<string, unknown>): CliOptions {

    const options: CliOptions = {};

    if (data.bExecutor !== undefined) {
        if (typeof data.bExecutor !== 'boolean') {
            throw new Problem(400, '执行成员标记必须是布尔值。');
        }

        if (data.bExecutor) {
            options.bExecutor = true;
        }
    }

    if (data.bFast !== undefined) {
        if (typeof data.bFast !== 'boolean') {
            throw new Problem(400, 'Fast 模式必须是布尔值。');
        }

        options.bFast = data.bFast;
    }

    if (data.effort !== undefined) {
        if (typeof data.effort !== 'string') {
            throw new Problem(400, '能力等级必须是文本。');
        }

        if (!['minimal', ...codexEfforts].includes(data.effort)) {
            throw new Problem(400, '未知的 Agent 能力等级。');
        }

        options.effort = data.effort;
    }

    return options;
}

export function validateOptions(
    config: CliConfig, model: CliModel, options: CliOptions, templates?: CliTemplate[]
): void {

    let current = templates;

    // 草稿提交和实际执行可能相隔很久，续接前按本机最新能力核对原选择。
    if (config.template === 'codex') {
        if (    options.bFast !== undefined
            ||  options.effort !== undefined) {
            current ??= cliTemplates();
        }
    }

    const capabilities = cliCapabilities(config, model, current);

    if (options.bFast !== undefined) {
        if (typeof options.bFast !== 'boolean') {
            throw new Problem(400, 'Fast 模式必须是布尔值。');
        }

        if (!capabilities.bFast) {
            throw new Problem(400, model.model + ' 当前配置不支持设置 Fast 模式，请调整模型或恢复默认值。');
        }
    }

    if (options.effort !== undefined) {
        if (!capabilities.efforts.includes(options.effort)) {
            throw new Problem(400, model.model + ' 当前配置不支持所选能力等级，请调整模型或恢复默认值。');
        }
    }
}
