import { createContext, useContext, useState, type ReactElement, type ReactNode } from 'react';
import type { LiveOutput, TaskSnapshot } from '../shared/contracts';
import { memberStates, type MemberState } from '../shared/member-status';
import { roleName } from '../shared/agents';
import type { CliChoice } from '../shared/cli';

interface TaskOutput {
    taskId: string;

    output?: LiveOutput;
}

export const OutputContext = createContext<{ publish?: (update: TaskOutput) => void }>({});
export const StatesContext = createContext<MemberState[]>([]);

export function MemberStatusProvider({ task, children }: { task: TaskSnapshot; children: ReactNode }): ReactElement {

    const [live, setLive] = useState<TaskOutput>({ taskId: '' });
    const output = task.id === live.taskId ? live.output : undefined;
    const members = memberStates(task, output);

    return <OutputContext value={{ publish: setLive }}>
        <StatesContext value={members}>{children}</StatesContext>
    </OutputContext>;
}

export function MemberBadge({ index }: { index: number }): ReactElement {

    const member = useContext(StatesContext)[index];
    let badge = <></>;

    if (member) {
        const { status } = member;
        let label = '空闲';

        if (status === 'busy') {
            label = '忙碌中';
        } else if (status === 'error') {
            label = '异常';
        }

        badge = <span className="member-badge" data-status={status}>{label}</span>;
    }

    return badge;
}

function renderMember(choices: CliChoice[], { id, index, name, binding }: MemberState): ReactElement {

    return <li key={id}>
        <span className="member-role">@{roleName(index, binding ?? choices[index])}</span>
        <span className="member-name" title={name}>{name}</span>
        <MemberBadge index={index} />
    </li>;
}

export function MemberStrip({ choices }: { choices: CliChoice[] }): ReactElement {

    const members = useContext(StatesContext);
    let strip = <></>;

    if (members.length > 0) {
        strip = <ul className="member-strip" aria-label="成员状态" tabIndex={0}>
            {members.map(renderMember.bind(null, choices))}
        </ul>;
    }

    return strip;
}
