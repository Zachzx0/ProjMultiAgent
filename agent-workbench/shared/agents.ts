import type { CliBinding } from './cli.js';

// 旧任务在创建时已按 CLI 和模型去重。新加入的成员即使使用同一模型也拥有独立身份。
export function agentKey(binding: CliBinding): string {

    const { config, verification } = binding;

    return binding.agentId ?? JSON.stringify([config.id, verification.provider, verification.model]);
}
