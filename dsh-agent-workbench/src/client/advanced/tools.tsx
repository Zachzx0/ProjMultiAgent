import React from 'react';
import {
    agentName, chooseModel, describeAgent, type CliChoice, type CliConfig, type CliEntry,
    type CliProposal, type CliReceipt,
} from '@workbench/cli';
import type { WorkbenchProps } from '../api';
import { managedModel } from '../workspace/team';
import { Confirm, errorMessage } from './common';

interface ModelProps extends WorkbenchProps {
    entries: CliEntry[];
}

interface HandoffProps extends ModelProps {
    refresh(): void;
}

interface SuggestionProps extends ModelProps {
    draft: CliConfig;

    apply(config: CliConfig): void;
}

interface HandoffState {
    author: string;

    reviewer: string;

    bBusy: boolean;

    bRead: boolean;

    receipt?: CliReceipt;

    error: string;
}

interface Option {
    choice: CliChoice;

    label: string;
}

function modelOptions(entries: CliEntry[]): Map<string, Option> {

    const options = new Map<string, Option>();

    for (const { config } of entries) {
        if (managedModel(config)) {
            continue;
        }

        for (const item of config.models) {
            const choice = chooseModel(config, item);
            const label = describeAgent(config, item);
            options.set(JSON.stringify(choice), { choice, label });
        }
    }

    return options;
}

function optionRows(options: Map<string, Option>): React.ReactElement[] {

    const rows = [];

    for (const [key, item] of options) {
        rows.push(<option key={key} value={key}>{item.label}</option>);
    }

    return rows;
}

export class Handoff extends React.Component<HandoffProps, HandoffState> {
    public state: HandoffState = { author: '', reviewer: '', bBusy: false, bRead: false, error: '' };

    public render(): React.ReactElement {

        const { t, entries } = this.props;
        const { bBusy, bRead, error, receipt, author, reviewer } = this.state;
        const options = modelOptions(entries);
        const rows = optionRows(options);
        const change = this.select.bind(this);
        let report = <></>;

        if (receipt) {
            const steps = [];

            for (const step of receipt.steps) {
                steps.push(<li key={steps.length}>{step}</li>);
            }

            report = <section>
                <strong>{t(receipt.bPassed ? 'advPassed' : 'advFailed')}</strong>
                <p>{receipt.message}</p>
                <ol>{steps}</ol>
            </section>;
        } else if (bRead) {
            report = <p>{t('advNoReceipt')}</p>;
        }

        return <details>
            <summary>{t('advHandoff')}</summary>
            <fieldset disabled={bBusy}>
                <p>{t('advHandoffHint')}</p>
                <div className="awb-grid">
                    <label>{t('advAuthor')}<select name="author" value={author} onChange={change}>
                        <option value="">{t('advChoose')}</option>{rows}
                    </select></label>
                    <label>{t('advReviewModel')}<select name="reviewer" value={reviewer} onChange={change}>
                        <option value="">{t('advChoose')}</option>{rows}
                    </select></label>
                </div>
                <button type="button" onClick={this.load.bind(this)}>{t('advReceipt')}</button>
                {this.confirm(options.get(author), options.get(reviewer))}
                {report}
                {bBusy && <p role="status">{t('advBusy')}</p>}
                {error && <p role="alert">{error}</p>}
            </fieldset>
        </details>;
    }

    private select(event: React.ChangeEvent<HTMLSelectElement>): void {

        const { name, value } = event.currentTarget;

        if (name === 'author') {
            this.setState({ author: value });
        } else {
            this.setState({ reviewer: value });
        }
    }

    private confirm(author?: Option, reviewer?: Option): React.ReactElement {

        const { t } = this.props;
        let button = <></>;

        if (author && reviewer) {
            if (author.choice.id !== reviewer.choice.id) {
                const body = { author: author.choice, reviewer: reviewer.choice };
                const detail = `${author.label} → ${reviewer.label}\n${t('advPairWarning')}`;
                button = <Confirm key={JSON.stringify(body)} label={t('advPair')} t={t} detail={detail}
                    run={this.request.bind(this, body)} />;
            }
        }

        return button;
    }

    private load(): void {

        void this.request();
    }

    private async request(body?: object): Promise<void> {

        const { api, refresh } = this.props;
        this.setState({ error: '', bBusy: true, bRead: false, receipt: undefined });

        try {
            let receipt: CliReceipt;

            if (body) {
                receipt = await api.request<CliReceipt>('/api/cli/pair', 'POST', body);
                refresh();
            } else {
                receipt = await api.request<CliReceipt>('/api/cli/receipt');
            }

            this.setState({ receipt, bRead: true });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }
}

export class Suggestion extends React.Component<SuggestionProps> {
    public state = { query: '', assistant: '', bBusy: false, error: '', notice: '' };

    private bMounted = false;

    public componentDidMount(): void {

        this.bMounted = true;
    }

    public componentWillUnmount(): void {

        this.bMounted = false;
    }

    public render(): React.ReactElement {

        const { t, entries, draft } = this.props;
        const { query, assistant, bBusy, error, notice } = this.state;
        const options = modelOptions(entries);
        const selected = options.get(assistant);
        let bValid = /^(?:[\p{L}\d. _-]+|[A-Za-z]:[\\/][^\r\n?*"<>|=]+)$/u.test(query.trim());

        if (bValid) {
            bValid = !/(?:\s--|\bsk-|\bgh[pousr]_|\bAIza|\bbearer\s|\b(?:api[-_]?key|token|password|secret)\s)/i.test(query);
        }

        let suggestion = <></>;
        let assist = <></>;

        if (bValid) {
            suggestion = <button type="button" onClick={this.suggest.bind(this)}>{t('advSuggest')}</button>;

            if (selected) {
                const detail = `${selected.label}\n${t('advAssistWarning')}`;
                assist = <Confirm key={JSON.stringify([assistant, query, draft])} label={t('advAssist')}
                    detail={detail} t={t} run={this.request.bind(this, selected.choice)} />;
            }
        }

        return <fieldset disabled={bBusy}>
            <label>{t('advQuery')}<input value={query} maxLength={1024} autoComplete="off" onChange={this.query.bind(this)} /></label>
            <p>{t('advPrivacy')}</p>
            {suggestion}
            <label>{t('advAssistant')}<select value={assistant} onChange={this.select.bind(this)}>
                <option value="">{t('advChoose')}</option>{optionRows(options)}
            </select></label>
            {assist}
            {bBusy && <p role="status">{t('advBusy')}</p>}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
        </fieldset>;
    }

    private query(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ query: event.currentTarget.value, notice: '', error: '' });
    }

    private select(event: React.ChangeEvent<HTMLSelectElement>): void {

        this.setState({ assistant: event.currentTarget.value });
    }

    private suggest(): void {

        void this.request();
    }

    private async request(choice?: CliChoice): Promise<void> {

        const { api, draft, apply, t } = this.props;
        const query = this.state.query.trim();
        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const action = choice ? 'assist' : 'suggest';
            const proposal = await api.request<CliProposal>(`/api/cli/${action}`, 'POST', { query, choice });

            if (draft !== this.props.draft) {
                throw new Error(t('advDraftChanged'));
            }

            const { id, revision } = draft;
            const name = draft.name || proposal.config.name;
            const models = [];

            for (const model of proposal.config.models) {
                const saved = agentName(draft, model);
                models.push(saved ? { ...model, agentName: saved } : model);
            }

            if (this.bMounted) {
                apply({ ...proposal.config, name, id, revision, models });
                this.setState({ notice: proposal.message });
            }
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }
}
