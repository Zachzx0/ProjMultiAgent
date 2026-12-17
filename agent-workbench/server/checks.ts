import type { ChatMessage, Execution } from '../shared/contracts.js';
import { commandLabel, presetProfile, type ProjectCommand } from '../shared/project.js';
import { Problem } from './problem.js';
import { profileDigest, readProfile } from './profiles.js';

function checkRepairLimit(value: unknown): number {

    if (typeof value !== 'number') {
        throw new Problem(400, '请指定自动修复轮数。');
    }

    if (!Number.isInteger(value)) {
        throw new Problem(400, '自动修复轮数必须为整数。');
    }

    if (    value < 0
        ||  value > 10) {
        throw new Problem(400, '自动修复轮数应在 0 到 10 之间。');
    }

    return value;
}

export function prepareChecks(state: Execution, fields: Record<string, unknown>, savedRoot: string): void {

    const bCheck =     state.bBuild === true
                   ||  state.bTest === true;
    const { profileRevision, repairLimit } = fields;

    if (fields.profile !== undefined) {
        throw new Problem(400, '请先确认保存配置，再按版本启动检查。');
    }

    if (repairLimit !== undefined) {
        state.repairLimit = checkRepairLimit(repairLimit);

        if (state.repairLimit > 0) {
            if (!bCheck) {
                throw new Problem(400, '启用自动修复需要勾选构建或测试。');
            }
        }
    }

    if (profileRevision !== undefined) {
        if (!bCheck) {
            throw new Problem(400, '请勾选需要运行的检查。');
        }

        const saved = readProfile(state.directory, savedRoot);

        if (!saved.profile) {
            throw new Problem(409, '该项目没有已确认的配置。');
        }

        if (saved.revision !== profileRevision) {
            throw new Problem(409, '项目配置已更新，请重新打开确认框。');
        }

        if (saved.bChanged) {
            throw new Problem(409, '项目脚本已变化，请重新确认保存配置。');
        }

        state.profile = saved.profile;
    } else if (bCheck) {
        // 旧版调用只提交两个开关，继续使用原 npm 执行路径和手动重试方式。
        if (repairLimit !== undefined) {
            state.profile = presetProfile('npm');
        }
    }

    if (state.profile) {
        if (state.bBuild) {
            projectStep(state, 'build');
        }

        if (state.bTest) {
            projectStep(state, 'test');
        }

        state.profileHash = profileDigest(state.directory, savedRoot, state.profile);
    }
}

export function projectStep(state: Execution, stage: string): ProjectCommand {

    if (!state.profile) {
        throw new Problem(409, '找不到本次执行的项目配置。');
    }

    const step = stage === 'build' ? state.profile.build : state.profile.test;

    if (!step) {
        throw new Problem(400, '项目配置未提供所选检查。');
    }

    return step;
}

export function checkLabel(state: Execution): string {

    let label = state.stage === 'build' ? 'npm run build' : 'npm test';

    if (state.profile) {
        label = commandLabel(projectStep(state, state.stage));
    }

    return label;
}

export function confirmScripts(state: Execution, savedRoot: string): void {

    if (!state.profile) {
        throw new Problem(409, '该任务没有可确认的检查配置。');
    }

    if (!state.pendingHash) {
        throw new Problem(409, '当前没有待确认的脚本变更。');
    }

    const current = profileDigest(state.directory, savedRoot, state.profile);

    if (state.pendingHash !== current) {
        throw new Problem(409, '脚本再次变化，请点击「重新核对脚本」以刷新状态。');
    }

    state.profileHash = current;
    delete state.pendingHash;
}

// 脚本输出仅作诊断材料。保留原方案与已写入版本，清除上轮候选及复审回执。
export function beginRepair(state: Execution, failure: string): ChatMessage {

    delete state.assignments;
    delete state.contributions;
    state.repairRound = (state.repairRound ?? 0) + 1;
    state.repairLog = failure;
    state.stage = 'code';
    state.round = 1;
    state.changes = [];
    state.reviews = [];
    state.feedback = '';
    state.result = '';

    return { role: 'system', text: failure + '\n已交回主办修复，第 ' + state.repairRound + ' / ' + state.repairLimit + ' 轮。' };
}
