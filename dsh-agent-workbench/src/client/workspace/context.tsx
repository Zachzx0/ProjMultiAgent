import React from 'react';
import type { ConversationExcerpt } from '../../shared/protocol';
import type { WorkbenchProps } from '../api';
import { Confirm, errorMessage } from '../advanced/common';

export function NativeViews({ t, navigation, sessionId }: WorkbenchProps): React.ReactElement {

    const bContext = navigation.available('context');
    const bFleet = navigation.available('fleet');

    return <div className="wb-line">
        {bContext && <button type="button" onClick={navigation.open.bind(navigation, sessionId, 'context')}>
            {t('wbContextOpen')}
        </button>}
        {bFleet && <button type="button" onClick={navigation.open.bind(navigation, sessionId, 'fleet')}>
            {t('wbFleet')}
        </button>}
        {!bContext && <small>{t('wbContext')}</small>}
    </div>;
}

interface ChatProps extends WorkbenchProps {
    onDraft(content: string): void;
}

interface ChatState extends ConversationExcerpt {
    preview: string;

    error: string;

    bLoading: boolean;
}

export class ChatDraft extends React.Component<ChatProps, ChatState> {
    public state: ChatState = { preview: '', messages: [], error: '', bLoading: true };

    public componentDidMount(): void {

        void this.load();
    }

    public render(): React.ReactElement {

        const { t, onDraft } = this.props;
        const { preview, summary, messages, error, bLoading } = this.state;
        const bTooLong = preview.length > 50000;
        const bInvalid =    bTooLong
                         || !preview.trim();
        const options = [];

        for (const [index, message] of messages.entries()) {
            options.push(<button key={index} type="button" onClick={this.append.bind(this, message.text)}>
                <strong>{message.role}</strong> · {message.text.slice(0, 180)}{message.text.length > 180 && '…'}
            </button>);
        }

        return <div className="wb-stack">
            <NativeViews {...this.props} />
            {bLoading && <small role="status">{t('wbLoading')}</small>}
            {error && <p role="alert" className="wb-error">{error}</p>}
            {!bLoading && !options.length && <p>{t('wbNoChat')}</p>}
            {summary && <button onClick={this.append.bind(this, summary)}>{t('wbSummary')}</button>}
            {options.length > 0 && <>
                <strong>{t('wbPickChat')}</strong>
                <div className="wb-stack wb-pick-chat">{options}</div>
            </>}
            <label className="wb-stack">{t('wbPreview')}
                <textarea rows={7} value={preview} onChange={this.edit.bind(this)} />
            </label>
            {bTooLong && <p className="wb-error" role="alert">{t('wbTooLong')}</p>}
            <small>{t('wbPrivacy')}</small>
            <button className="wb-primary" disabled={bInvalid}
                onClick={onDraft.bind(null, preview)}>{t('wbToDraft')}</button>
        </div>;
    }

    private async load(): Promise<void> {

        const { api, sessionId } = this.props;

        try {
            const { messages, summary } = await api.send<ConversationExcerpt>({ action: 'chat', sessionId });
            this.setState({ messages, summary });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bLoading: false });
        }
    }

    private append(text: string): void {

        const { preview } = this.state;
        this.setState({ preview: preview ? `${preview}\n\n${text}` : text });
    }

    private edit(event: React.ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ preview: event.currentTarget.value });
    }
}

interface MemoryProps extends WorkbenchProps {
    directory: string;

    content: string;

    onAttach?(content: string): void;
}

export class Memory extends React.Component<MemoryProps> {
    public state = { query: '', text: '', error: '', notice: '', bBusy: false };

    public render(): React.ReactElement {

        const { directory, onAttach, content, t } = this.props;
        const { query, text, error, notice, bBusy } = this.state;
        const separatorLength = content ? 2 : 0;
        const bTooLong = (content.length + text.length + separatorLength) > 50000;
        const bCanSave = text.trim().length <= 16000;
        const bInvalid =    bTooLong
                         || !text.trim();

        return <details>
            <summary>{t('wbMemory')} · dsh-memory</summary>
            <fieldset disabled={bBusy} className="wb-stack">
                <small>{t('wbMemoryScope')} · {directory || t('wbGlobal')}</small>
                {onAttach && <>
                    <label className="wb-stack">{t('wbMemoryQuery')}
                        <input maxLength={2000} value={query} onChange={this.query.bind(this)} />
                    </label>
                    <button type="button" disabled={!query.trim()} onClick={this.search.bind(this)}>{t('wbMemorySearch')}</button>
                </>}
                <label className="wb-stack">{t('wbMemoryEdit')}
                    <textarea rows={5} value={text} onChange={this.edit.bind(this)} />
                </label>
                {!onAttach && content && <button type="button" onClick={this.useResult.bind(this)}>{t('wbMemoryResult')}</button>}
                {onAttach && <>
                    <small>{t('wbMemoryShare')}</small>
                    {bTooLong && <p className="wb-error" role="alert">{t('wbTooLong')}</p>}
                    <button type="button" disabled={bInvalid}
                        onClick={this.attach.bind(this)}>{t('wbMemoryAttach')}</button>
                </>}
                {!bCanSave && <small>{t('wbSaveLimit')}</small>}
                {bCanSave && text.trim() && <Confirm key={text} label={t('wbMemorySave')} t={t}
                    detail={directory || t('wbGlobal')} run={this.save.bind(this)} />}
                {notice && <p role="status">{notice}</p>}
                {error && <p role="alert" className="wb-error">{error}</p>}
            </fieldset>
        </details>;
    }

    private query(event: React.ChangeEvent<HTMLInputElement>): void {

        this.setState({ query: event.currentTarget.value, error: '', notice: '' });
    }

    private edit(event: React.ChangeEvent<HTMLTextAreaElement>): void {

        this.setState({ text: event.currentTarget.value, error: '', notice: '' });
    }

    private useResult(): void {

        this.setState({ text: this.props.content, error: '', notice: '' });
    }

    private attach(): void {

        const { content, onAttach } = this.props;

        if (onAttach) {
            const { text } = this.state;
            onAttach(content ? `${content}\n\n${text}` : text);
            this.setState({ text: '', error: '', notice: this.props.t('wbMemoryAdded') });
        }
    }

    private async search(): Promise<void> {

        const { api, directory, t } = this.props;
        const query = this.state.query.trim();
        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const { text } = await api.send<{ text: string }>({ action: 'memorySearch', data: { query, directory } });
            this.setState({ text, notice: text ? '' : t('wbMemoryEmpty') });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }

    private async save(): Promise<void> {

        const { api, directory, t } = this.props;
        const data = { directory, content: this.state.text, confirmed: true };
        this.setState({ bBusy: true, error: '', notice: '' });

        try {
            const { text } = await api.send<{ text: string }>({ action: 'memorySave', data });
            this.setState({ notice: text || t('advSaved'), text: '' });
        } catch (error) {
            this.setState({ error: errorMessage(error) });
        } finally {
            this.setState({ bBusy: false });
        }
    }
}
