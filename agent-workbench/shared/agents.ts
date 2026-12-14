import type { CliBinding } from './cli.js';
import type { Execution } from './contracts.js';

// 旧任务在创建时已按 CLI 和模型去重。新加入的成员即使使用同一模型也拥有独立身份。
export function agentKey(binding: CliBinding): string {

    const { config, verification } = binding;

    return binding.agentId ?? JSON.stringify([config.id, verification.provider, verification.model]);
}

export const maxParallelMembers = 4;

// 旧快照按选择顺序串行复审。新回执携带成员下标，可乱序返回。
export function pendingMembers(state: Execution, teamSize: number): number[] {

    const members: number[] = [];
    const first = teamSize === 1 ? 0 : 1;
    const finished = new Set<number>();

    for (const [index, review] of state.reviews.entries()) {
        finished.add(review.member ?? index + first);
    }

    for (let index = first; index < teamSize; index++) {
        if (!finished.has(index)) {
            members.push(index);
        }
    }

    return members;
}
