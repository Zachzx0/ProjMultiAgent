import React from 'react';
import type { Execution, TaskEvent } from './contracts';
import { usageTable, usageText } from './usage';

interface UsageProps {
    events: TaskEvent[];

    execution?: Execution;

    t?: (key: string) => string;
}

export function UsagePanel({ events, execution, t = usageText }: UsageProps): React.ReactNode {

    const [header, ...rows] = React.useMemo(usageTable.bind(null, events, t), [events, t]);
    let panel: React.ReactNode = null;

    if (header) {
        const body = [];
        let duration: React.ReactNode = null;

        if (execution) {
            if (execution.durationMs !== undefined) {
                duration = <div>{t('wbUsageDuration')} {execution.durationMs}</div>;
            }
        }

        for (const [label, ...values] of rows) {
            const cells = [];

            for (const [i, value] of values.entries()) {
                cells.push(<td key={header[i + 1]}>{value}</td>);
            }

            body.push(<tr key={label}><th scope="row" style={{ textAlign: 'left' }}>{label}</th>{cells}</tr>);
        }

        panel = <details style={{ marginInline: 'var(--gutter, 0px)', fontSize: 13, maxHeight: '28vh', overflow: 'auto' }}>
            <summary style={{ cursor: 'pointer', lineHeight: 2 }}>{t('wbUsage')}</summary>
            {duration}
            <small>{t('wbUsageScope')}</small>
            <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderSpacing: '10px 4px', whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <thead><tr>{header.map(usageHeading)}</tr></thead>
                    <tbody>{body}</tbody>
                </table>
            </div>
        </details>;
    }

    return panel;
}

function usageHeading(label: string): React.ReactElement {

    return <th scope="col" key={label}>{label}</th>;
}
