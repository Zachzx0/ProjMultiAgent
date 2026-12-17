import { agentName, chooseModel, describeAgent, describeOptions, type CliChoice, type CliConfig,
    type CliModel, type CliOverview } from '../shared/cli';
import type { TaskSnapshot } from '../shared/contracts';
import { roleName } from '../shared/agents';

export interface Target {
    label: string;

    aliases: string[];

    choice: CliChoice;
}

export interface Command {
    member: number;

    action: string;

    text: string;

    model: string;
}

function target(config: CliConfig, model: CliModel): Target {

    const label = describeAgent(config, model);
    const aliases = [label, config.name, model.model, agentName(config, model)];

    return { label, aliases, choice: chooseModel(config, model) };
}

export function membersOf(task: TaskSnapshot): Target[] {

    const members: Target[] = [];

    for (const [index, binding] of (task.bindings ?? []).entries()) {
        const member = target(binding.config, binding.verification);
        member.choice.bExecutor = binding.bExecutor;
        member.label = '@' + roleName(index, binding) + ' · ' + member.label + describeOptions(binding);
        members.push(member);
    }

    return members;
}

export function modelsOf(overview: CliOverview): Target[] {

    const models: Target[] = [];

    for (const { config } of overview.entries) {
        for (const model of config.models) {
            models.push(target(config, model));
        }
    }

    return models;
}

function simplify(value: string): string {

    return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function matchesModel(model: string, query: string): boolean {

    const name = simplify(model);
    let bMatches = name.includes(query);

    // 允许将模型家族写在版本号前，如 astra6.3 对应 gpt-6.3-astra。
    if (!bMatches) {
        const parts = /^([a-z]+)(\d+)$/.exec(query);

        if (parts) {
            bMatches = name.includes(parts[2] + parts[1]);
        }
    }

    return bMatches;
}

export function findTarget(targets: Target[], input: string): number {

    const query = simplify(input);
    const exact = new Set<number>();
    const partial = new Set<number>();

    if (query) {
        for (const [index, item] of targets.entries()) {
            for (const alias of item.aliases) {
                if (simplify(alias) === query) {
                    exact.add(index);
                }
            }

            if (matchesModel(item.choice.model, query)) {
                partial.add(index);
            }
        }
    }

    const matches = exact.size ? exact : partial;

    return matches.size === 1 ? [...matches][0] : -1;
}

function findMember(members: Target[], input: string): number {

    const key = simplify(input);
    let member = findTarget(members, input);

    if (member < 0) {
        const slash = input.lastIndexOf(' / ');

        if (slash >= 0) {
            member = findTarget(members, input.slice(slash + 3));
        }
    }

    for (const index of members.keys()) {
        if (key === simplify(roleName(index, members[index].choice))) {
            member = index;
        }
    }

    return member;
}

function teamCommand(members: Target[], body: string, original: string): Command {

    const remove = /^(?:取消|移除|撤下|停用|剔除)\s*/;
    const change = /(?:重新开|新开|换成|换为|替换为|替换成|改为|改用|切换到|切换为)(?:一个)?\s*/;
    const rest = body.replace(remove, '').replace(/^(?:将|把|替换)\s*/, '');
    const swap = change.exec(rest);
    let source = rest;
    let model = '';

    if (swap) {
        source = rest.slice(0, swap.index);
        model = rest.slice(swap.index + swap[0].length).replace(/模型[。！!]*$/, '');
    }

    source = source.replace(/[\s，,。！!并]+$/, '').replace(/(?:模型)?(?:的)?(?:参与|参加)?$/, '');

    return { action: swap ? 'replace' : 'remove', member: findMember(members, source), text: original, model };
}

export function parseCommand(members: Target[], input: string, bInstruct: boolean): Command {

    const original = input.trim();
    const mention = original.replace(/^[@＠]/, '').replace(/^主\s+agent/i, '主Agent');
    let name = mention.split(/[\s:：,，]/, 1)[0];

    for (const item of members) {
        for (const alias of item.aliases) {
            if (alias.length > name.length) {
                if (mention.toLowerCase().startsWith(alias.toLowerCase())) {
                    if (/^[\s:：,，]|^$/.test(mention.slice(alias.length))) {
                        name = alias;
                    }
                }
            }
        }
    }

    const text = mention.slice(name.length).replace(/^[\s:：,，]+/, '');
    const member = findMember(members, name);
    const action = bInstruct ? 'instruct' : 'chat';
    let command = { action, member, text, model: '' };

    if (member === 0) {
        const body = text.replace(/^请\s*/, '');

        if (/^(取消|移除|撤下|停用|剔除)|^.+?(换成|换为|替换成|替换为|改为|改用|切换到|切换为)/.test(body)) {
            const candidate = teamCommand(members, body, original);

            if (candidate.member >= 0) {
                command = candidate;
            } else if (/参与|参加|模型|复审|执行\d+|成员|agent/i.test(body)) {
                command = candidate;
            } else if (/^(取消|移除|撤下|停用|剔除|替换)\s*[@＠a-z]/i.test(body)) {
                command = candidate;
            }
        }
    }

    return command;
}
