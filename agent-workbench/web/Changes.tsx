import type { ReactElement } from 'react';
import type { ProjectChange } from '../shared/contracts';

function renderChange(change: ProjectChange, index: number): ReactElement {

    let label = change.before ? '替换' : '新增';
    let result = <><strong>修改后</strong><pre>{change.after || '（删除此片段）'}</pre></>;

    if (change.operation === 'delete') {
        label = '删除文件';
        result = <p>人工采纳后删除整个文件。</p>;
    } else if (change.operation === 'rename') {
        label = '重命名';
        result = <p>人工采纳后重命名为 {change.destination}</p>;
    }

    return <details key={index} className="changes">
        <summary>{label} · {change.path}{change.destination && ' → ' + change.destination}</summary>
        {change.before && <><strong>修改前</strong><pre className="before">{change.before}</pre></>}
        {result}
    </details>;
}

export function Changes({ items }: { items: ProjectChange[] }): ReactElement {

    return <>{items.map(renderChange)}</>;
}
