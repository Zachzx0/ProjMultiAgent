import React from 'react';
import type { WorkbenchProps } from '../api';

export interface PanelProps extends WorkbenchProps {
    onChange(): void;
}

interface ConfirmProps {
    label: string;

    detail: string;

    t: WorkbenchProps['t'];

    run(): void;
}

export class Confirm extends React.Component<ConfirmProps> {
    public state = { bOpen: false };

    public render(): React.ReactElement {

        const { label, detail, t } = this.props;
        let content = <button type="button" onClick={this.toggle.bind(this)}>{label}</button>;

        if (this.state.bOpen) {
            content = <div className="awb-confirm">
                <p>{detail}</p>
                <button type="button" onClick={this.toggle.bind(this)}>{t('advCancel')}</button>
                <button type="button" onClick={this.submit.bind(this)}>{t('advConfirm')} · {label}</button>
            </div>;
        }

        return content;
    }

    private toggle(): void {

        this.setState({ bOpen: !this.state.bOpen });
    }

    private submit(): void {

        this.setState({ bOpen: false });
        this.props.run();
    }
}

export function errorMessage(error: unknown): string {

    return error instanceof Error ? error.message : String(error);
}

export function readLines(value: string): string[] {

    return value === '' ? [] : value.split('\n');
}
