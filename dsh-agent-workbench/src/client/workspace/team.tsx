import React from 'react';
import { choiceKey, chooseModel, cliCapabilities, type CliChoice, type CliOverview } from '@workbench/cli';
import type { WorkbenchProps } from '../api';

interface TeamProps {
    t: WorkbenchProps['t'];

    catalog: CliOverview;

    choices: CliChoice[];

    onChange(choices: CliChoice[]): void;
}

function effort(value: string): React.ReactElement {

    return <option key={value}>{value}</option>;
}

export function configurationName(catalog: CliOverview, id: string): string {

    let name = id;

    for (const { config } of catalog.entries) {
        if (config.id === id) {
            name = config.name;
            break;
        }
    }

    return name;
}

export class Team extends React.Component<TeamProps> {
    public render(): React.ReactElement {

        const { choices, t, catalog } = this.props;
        const selected = new Set(choices.map(choiceKey));
        const options = [];

        for (const { config } of catalog.entries) {
            for (const model of config.models) {
                const key = choiceKey(chooseModel(config, model));

                options.push(<option key={key} value={key} disabled={selected.has(key)}>
                    {model.agentName} {config.name} · {model.provider} / {model.model}
                </option>);
            }
        }

        return <section className="wb-stack">
            <div className="wb-line"><strong>{t('wbTeam')}</strong><small>{t('wbOrder')}</small></div>
            {choices.map(this.member.bind(this))}
            {choices.length === 1 && <small>{t('wbSolo')}</small>}
            <select value="" aria-label={t('wbPick')} disabled={!options.length} onChange={this.add.bind(this)}>
                <option value="" disabled>{t(options.length ? 'wbPick' : 'wbNoModels')}</option>
                {options}
            </select>
        </section>;
    }

    private add(event: React.ChangeEvent<HTMLSelectElement>): void {

        const { choices, catalog, onChange } = this.props;

        for (const { config } of catalog.entries) {
            for (const model of config.models) {
                const choice = chooseModel(config, model);

                if (choiceKey(choice) === event.target.value) {
                    onChange([...choices, choice]);
                }
            }
        }
    }

    private move(index: number, offset: number): void {

        const updated = [...this.props.choices];
        const [item] = updated.splice(index, 1);

        if (offset) {
            updated.splice(index + offset, 0, item);
        }

        this.props.onChange(updated);
    }

    private configure(index: number, event: React.ChangeEvent<HTMLSelectElement>): void {

        const updated = [...this.props.choices];
        const choice = { ...updated[index] };
        const { name, value } = event.target;

        if (name === 'fast') {
            delete choice.bFast;

            if (value) {
                choice.bFast = value === 'on';
            }
        } else {
            delete choice.effort;

            if (value) {
                choice.effort = value;
            }
        }

        updated[index] = choice;
        this.props.onChange(updated);
    }

    private options(choice: CliChoice, index: number): React.ReactNode {

        const { catalog, t } = this.props;
        let result: React.ReactNode = <span className="wb-error">{t('wbStale')}</span>;

        for (const entry of catalog.entries) {
            const { config } = entry;

            if (config.id !== choice.id) {
                continue;
            }

            const minimum = entry.catalogBaseRevision ?? config.revision;

            if (choice.revision < minimum || choice.revision > config.revision) {
                continue;
            }

            result = null;

            if (catalog.bSupportsTaskOptions) {
                const { bFast, efforts } = cliCapabilities(config, choice, catalog.templates);
                let speed = '';

                if (choice.bFast !== undefined) {
                    speed = choice.bFast ? 'on' : 'off';
                }

                result = <>
                    {bFast && <label className="wb-line">{t('wbFast')}
                        <select name="fast" value={speed} onChange={this.configure.bind(this, index)}>
                            <option value="">{t('wbDefault')}</option>
                            <option value="on">{t('wbOn')}</option>
                            <option value="off">{t('wbOff')}</option>
                        </select>
                    </label>}
                    {efforts.length > 0 && <label className="wb-line">{t('wbEffort')}
                        <select name="effort" value={choice.effort ?? ''} onChange={this.configure.bind(this, index)}>
                            <option value="">{t('wbDefault')}</option>
                            {efforts.map(effort)}
                        </select>
                    </label>}
                </>;
            }

            break;
        }

        return result;
    }

    private member(choice: CliChoice, index: number): React.ReactElement {

        const { t, choices, catalog } = this.props;

        return <div className="wb-line wb-surface" key={choiceKey(choice)}>
            <span className="wb-badge">{index + 1} · {t(index ? 'wbReviewer' : 'wbLead')}</span>
            <div className="wb-grow">{choice.provider} / <strong>{choice.model}</strong> · {configurationName(catalog, choice.id)}</div>
            <div className="wb-line">
                <button title={t('wbUp')} disabled={!index} onClick={this.move.bind(this, index, -1)}>↑</button>
                <button title={t('wbDown')} disabled={index + 1 === choices.length} onClick={this.move.bind(this, index, 1)}>↓</button>
                <button title={t('wbRemove')} onClick={this.move.bind(this, index, 0)}>×</button>
            </div>
            {this.options(choice, index)}
        </div>;
    }
}
