import React from 'react';
import type { WorkbenchProps } from './api';
import { Confirm, errorMessage } from './advanced/common';

export class PluginSettings extends React.Component<WorkbenchProps> {
    public state = { root: '', saved: '', error: '', notice: '', bBusy: true, bImported: false };

    public componentDidMount(): void {

        void this.read();
    }

    public render(): React.ReactElement {

        const { t } = this.props;
        const { saved, root, error, notice, bBusy, bImported } = this.state;

        return <div className="awb wb-stack" style={{ height: 'auto', background: 'transparent' }}>
            <fieldset className="wb-stack wb-surface" disabled={bBusy || bImported}>
                <label className="wb-stack">{t('wbImport')}
                    <input type="text" name="saved" value={saved} onChange={this.change.bind(this)} />
                </label>
                <small>{t('wbImportHint')}</small>
                {saved.trim() && <Confirm key={saved} t={t} label={t('wbImportAction')}
                    detail={saved.trim()} run={this.importSaved.bind(this)} />}
            </fieldset>
            <fieldset className="wb-stack wb-surface" disabled={bBusy}>
                <label className="wb-stack">{t('wbMemoryPath')}
                    <input type="text" name="root" value={root} onChange={this.change.bind(this)} />
                </label>
                <small>{t('wbMemoryHint')}</small>
                <Confirm key={root} t={t} label={t('wbMemoryConfig')} detail={root.trim() || t('wbAutoDetect')}
                    run={this.configureMemory.bind(this)} />
            </fieldset>
            {notice && <span role="status">{notice}</span>}
            {error && <div role="alert" className="wb-error">{error}</div>}
        </div>;
    }

    private change(event: React.ChangeEvent<HTMLInputElement>): void {

        const { name, value } = event.currentTarget;
        this.setState({ ...this.state, [name]: value, notice: '', error: '' });
    }

    private async read(): Promise<void> {

        try {
            const { root } = await this.props.api.send<{ root: string }>({ action: 'memoryLocation' });
            this.setState({ root });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async importSaved(): Promise<void> {

        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const { count } = await this.props.api.send<{ count: number }>({
                action: 'import', path: this.state.saved.trim(), data: { confirmed: true },
            });
            this.setState({ bImported: true, notice: `${count} ${this.props.t('wbImportDone')}` });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async configureMemory(): Promise<void> {

        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const { root } = await this.props.api.send<{ root: string }>({
                action: 'memoryConfig', path: this.state.root.trim(), data: { confirmed: true },
            });
            this.setState({ root, notice: this.props.t('advSaved') });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }
}
