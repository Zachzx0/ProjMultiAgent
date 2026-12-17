import React from 'react';
import { choiceKey, chooseModel, cliCapabilities, type CliConfig, type CliChoice, type CliOptions, type CliOverview } from '@workbench/cli';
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

export function roleKey(index: number, member: CliOptions = {}): string {

    let key = 'wbLead';

    if (index > 0) {
        key = member.bExecutor ? 'wbExecutor' : 'wbReviewer';
    }

    return key;
}

export function roleHints(members: CliOptions[], t: WorkbenchProps['t']): React.ReactNode {

    let bExecutor = false;
    let bReviewer = false;

    for (const member of members.slice(1)) {
        if (member.bExecutor) {
            bExecutor = true;
        } else {
            bReviewer = true;
        }
    }

    return members.length > 0 && <>
        {!bExecutor && <small>{t('wbLeadExecutes')}</small>}
        {!bReviewer && <small>{t('wbSolo')}</small>}
    </>;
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

export function managedModel(config: CliConfig): boolean {

    return    config.source === 'dsh-native'
          ||  config.source === 'dsh-acp';
}

export function supportsRole(config: CliConfig, index: number, bExecutor: boolean, directory: string): boolean {

    const { roles } = config;
    let bAllowed = true;

    if (roles) {
        if (index === 0) {
            bAllowed = roles.bAuthor;
        } else {
            bAllowed = bExecutor ? roles.bExecutor : roles.bReviewer;
        }

        if (directory) {
            if (!roles.bProject) {
                if (index === 0) {
                    bAllowed = false;
                } else if (bExecutor) {
                    bAllowed = false;
                }
            }
        }
    }

    return bAllowed;
}

export function modelSource(config: CliConfig, t: WorkbenchProps['t']): string {

    let label = 'wbCommand';

    if (config.source === 'dsh-native') {
        label = 'wbNative';
    } else if (config.source === 'dsh-acp') {
        label = 'wbAcp';
    }

    return t(label);
}

export function modelCapabilities(config: CliConfig, t: WorkbenchProps['t']): string {

    const { roles } = config;
    let text = modelSource(config, t);

    if (roles) {
        const labels = [];

        if (roles.bAuthor) {
            labels.push(t('wbLead'));
        }

        if (roles.bExecutor) {
            labels.push(t('wbExecutor'));
        }

        if (roles.bReviewer) {
            labels.push(t('wbReviewer'));
        }

        if (roles.bProject) {
            labels.push(t('wbProjectRole'));
        }

        if (labels.length) {
            text += ' · ' + labels.join(' / ');
        } else {
            text += ' · ' + t('wbNoRoles');
        }

        if (roles.message) {
            text += ' · ' + roles.message;
        }
    }

    return text;
}

function canAdd(config: CliConfig, index: number): boolean {

    const { roles } = config;
    let bAllowed = true;

    if (roles) {
        if (index > 0) {
            bAllowed =    roles.bReviewer
                       || roles.bExecutor;
        } else {
            bAllowed = roles.bAuthor;
        }
    }

    return bAllowed;
}

export class Team extends React.Component<TeamProps> {
    public render(): React.ReactElement {

        const { choices, t, catalog } = this.props;
        const selected = new Set(choices.map(choiceKey));
        const options = [];

        for (const { config } of catalog.entries) {
            for (const model of config.models) {
                const key = choiceKey(chooseModel(config, model));

                let bDisabled = selected.has(key);

                if (!bDisabled) {
                    bDisabled = !canAdd(config, choices.length);
                }

                let source = modelSource(config, t);

                if (model.bCodeBuddyAcp) {
                    source = t('wbBuddy');
                }

                options.push(<option key={key} value={key} disabled={bDisabled}>
                    {model.agentName} {config.name} · {model.provider} / {model.model} · {source}
                </option>);
            }
        }

        return <section className="wb-stack">
            <div className="wb-line"><strong>{t('wbTeam')}</strong><small>{t('wbOrder')}</small></div>
            {choices.map(this.member.bind(this))}
            {roleHints(choices, t)}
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
                    if (config.roles) {
                        if (choices.length > 0) {
                            if (!config.roles.bReviewer) {
                                choice.bExecutor = true;
                            }
                        }
                    }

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

        if (updated.length) {
            const lead = { ...updated[0] };
            delete lead.bExecutor;
            updated[0] = lead;
        }

        this.props.onChange(updated);
    }

    private configure(index: number, event: React.ChangeEvent<HTMLSelectElement>): void {

        const updated = [...this.props.choices];
        const choice = { ...updated[index] };
        const { name, value } = event.target;

        if (name === 'role') {
            delete choice.bExecutor;

            if (value === 'executor') {
                choice.bExecutor = true;
            }
        } else if (name === 'fast') {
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

        let capabilities = '';
        let bExecutor = true;
        let bReviewer = true;

        for (const { config } of catalog.entries) {
            if (config.id === choice.id) {
                for (const model of config.models) {
                    if (model.model === choice.model) {
                        if (model.provider === choice.provider) {
                            if (model.bCodeBuddyAcp) {
                                capabilities = t('wbBuddyInfo');
                            }
                        }
                    }
                }

                if (config.roles) {
                    capabilities = modelCapabilities(config, t);
                    bExecutor = config.roles.bExecutor;
                    bReviewer = config.roles.bReviewer;
                }

                break;
            }
        }

        return <div className="wb-line wb-surface" key={choiceKey(choice)}>
            <span className="wb-badge">{index + 1} · {t(roleKey(index, choice))}</span>
            <div className="wb-grow">{choice.provider} / <strong>{choice.model}</strong> · {configurationName(catalog, choice.id)}</div>
            {index > 0 && <select aria-label={`${t('wbRole')} ${index + 1}`} name="role"
                value={choice.bExecutor ? 'executor' : 'reviewer'} onChange={this.configure.bind(this, index)}>
                <option value="executor" disabled={!bExecutor}>{t('wbExecutor')}</option>
                <option value="reviewer" disabled={!bReviewer}>{t('wbReviewer')}</option>
            </select>}
            <div className="wb-line">
                <button title={t('wbUp')} disabled={!index} onClick={this.move.bind(this, index, -1)}>↑</button>
                <button title={t('wbDown')} disabled={index + 1 === choices.length} onClick={this.move.bind(this, index, 1)}>↓</button>
                <button title={t('wbRemove')} onClick={this.move.bind(this, index, 0)}>×</button>
            </div>
            {this.options(choice, index)}
            {capabilities && <small>{capabilities}</small>}
        </div>;
    }
}
