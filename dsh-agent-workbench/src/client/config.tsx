import React from 'react';
import type { WorkbenchProps } from './api';

export class Installation extends React.Component<WorkbenchProps> {
    public state = { root: '', current: '', error: '', bBusy: true, bConfirm: false, bSaved: false };

    public componentDidMount(): void {

        void this.read();
    }

    public render(): React.ReactElement {

        const { t } = this.props;
        const { current, root, error, bBusy, bConfirm, bSaved } = this.state;

        return <div className="awb" style={{ height: 'auto', background: 'transparent' }}>
            <fieldset className="wb-stack wb-surface" disabled={bBusy}>
                <label className="wb-stack">{t('bridgeFolder')}
                    <input type="text" value={root} placeholder={current} onChange={this.change.bind(this)} />
                </label>
                <small>{t('bridgeHint')}</small>
                <div className="wb-line">
                    <button onClick={this.save.bind(this)}>{t(bConfirm ? 'bridgeConfirm' : 'bridgeSave')}</button>
                    {bSaved && <span role="status">{t('bridgeSaved')}</span>}
                </div>
                {bConfirm && <p>{t('bridgeTrust')}</p>}
                {error && <div role="alert" className="wb-error">{error}</div>}
            </fieldset>
        </div>;
    }

    private change(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ root: event.target.value, bConfirm: false, bSaved: false, error: '' });
    }

    private async read(): Promise<void> {

        try {
            const { root, bConfigured } = await this.props.api.location();
            this.setState({ root: bConfigured ? root : '', current: root });
        } catch (error) {
            this.setState({ error: String(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async save(): Promise<void> {

        if (!this.state.bConfirm) {
            this.setState({ bConfirm: true });
        } else {
            this.setState({ bBusy: true, bConfirm: false, error: '' });

            try {
                await this.props.api.configure(this.state.root.trim());
                this.setState({ bSaved: true });
            } catch (error) {
                this.setState({ error: String(error) });
            } finally {
                this.setState({ bBusy: false });
            }
        }
    }
}
