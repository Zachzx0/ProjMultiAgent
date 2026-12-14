import type { CliModel } from '../../shared/cli.js';
import { maxCliModels, readModel } from './config.js';
import { execute } from './process.js';

function parseModels(output: string): CliModel[] {

    const models: CliModel[] = [];
    const seen = new Set<string>();

    // agy models 的两列分别是 --model 使用的标识和显示名，忽略进度、诊断和未知格式。
    for (const line of output.split(/\r?\n/)) {
        const columns = line.split('\t');

        if (columns.length !== 2) {
            continue;
        }

        const [id, label] = columns;

        if (!label.trim()) {
            continue;
        }

        try {
            const item = readModel({ provider: 'Antigravity', model: id, agentName: label });

            if (!seen.has(item.model)) {
                seen.add(item.model);
                models.push(item);
            }
        } catch {
            // 单行不符合工作台的标识或名称限制时，继续读取其余模型。
            continue;
        }

        if (models.length === maxCliModels) {
            break;
        }
    }

    return models;
}

export async function readAntigravityCatalog(executable: string, help: string, cwd: string, signal: AbortSignal) {

    let models: CliModel[] = [];
    let message = '当前 Antigravity 未列出 models 命令，请更新后重新扫描，或编辑配置手动添加模型。';

    if (/^[ \t]*models(?:[ \t]+[^\r\n]*)?\r?$/m.test(help)) {
        try {
            const output = await execute(executable, ['models'], cwd, '', signal, 20000);
            models = parseModels(output);

            if (models.length > 0) {
                message = '已从 Antigravity 读取 ' + models.length + ' 个模型，可在「编辑」中修改 Agent 名称。';
            } else {
                message = 'Antigravity 未返回可识别的模型，请确认已登录且账号有可用模型后重新扫描。';
            }
        } catch {
            signal.throwIfAborted();
            message = '未能读取 Antigravity 模型，请检查登录和网络后重新扫描。';
        }
    }

    return { models, message };
}
