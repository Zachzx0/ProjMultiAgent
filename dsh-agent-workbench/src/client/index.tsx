import React from 'react';
import { PACKAGE_NAME } from '../shared/protocol';
import { WorkbenchClient } from './api';
import { Activities, type ActivityContext } from './activities';
import { Installation } from './config';
import { Workbench, en, zh } from './workspace';
import { en as advancedEn, zh as advancedZh } from './advanced';

declare const workbenchStyle: string;

const panel = 'local-agent-workbench';
const namespace = 'localAgentWorkbench';

const dictionaries = {
    zh: {
        ...zh, ...advancedZh,
        bridgeView: '多 Agent 协作', bridgeSelectError: '无法选择任务，点击重试',
        bridgeFolder: '工作台安装目录', bridgeSave: '保存目录', bridgeConfirm: '信任并保存',
        bridgeSaved: '已保存。重新打开工作台以使用新配置。',
        bridgeHint: '留空使用插件旁的 agent-workbench 目录。切换目录前请保存草稿。',
        bridgeTrust: '启动时会运行此目录下的 AgentWorkbench.exe，重启时由托盘重新加载后台。请确认你信任该程序。',
        bridgeBusy: '本地服务正忙，请等任务或其他操作完成后再试。',
        bridgeRestartUnsupported: '当前服务不支持重启，请更新工作台并手动重新启动托盘服务。',
        bridgeRestartFailed: '未能确认重启成功，请检查托盘服务并重新连接。',
        bridgeUnavailable: '未能连接插件宿主，请检查插件是否已启用。',
        bridgeDirectory: '找不到可用的工作台。请先构建工作台，并在插件详情中核对安装目录。',
        bridgeOffline: '未连接到工作台。请启动新版托盘服务，或检查插件详情中的安装目录。',
        bridgeVersion: '工作台服务版本不匹配，请更新工作台并重启托盘服务。',
        bridgeInvalid: '工作台请求无效，请刷新后重试。',
        bridgeReadOnly: '当前环境不允许保存插件配置。'
    },
    en: {
        ...en, ...advancedEn,
        bridgeView: 'Agent collaboration', bridgeSelectError: 'Could not select task. Click to retry.',
        bridgeFolder: 'Workbench installation folder', bridgeSave: 'Save folder', bridgeConfirm: 'Trust and save',
        bridgeSaved: 'Saved. Reopen the workbench to use the new settings.',
        bridgeHint: 'Leave blank for the adjacent agent-workbench folder. Save drafts before switching.',
        bridgeTrust: 'Starting runs AgentWorkbench.exe from this folder. Restarting reloads the service through the tray. Confirm that you trust this program.',
        bridgeBusy: 'The local service is busy. Wait for tasks or other operations to finish and try again.',
        bridgeRestartUnsupported: 'This service cannot restart remotely. Update the workbench and restart the tray service manually.',
        bridgeRestartFailed: 'Could not confirm the restart. Check the tray service and reconnect.',
        bridgeUnavailable: 'Cannot reach the plugin host. Check that the plugin is enabled.',
        bridgeDirectory: 'Build the workbench and check the installation folder in plugin details.',
        bridgeOffline: 'Start the updated tray service or check the installation folder in plugin details.',
        bridgeVersion: 'Incompatible service version. Update the workbench and restart the tray service.',
        bridgeInvalid: 'Invalid workbench request. Refresh and try again.',
        bridgeReadOnly: 'This environment cannot save plugin settings.'
    }
};

type Dispose = () => void;

interface SlotProps {
    sessionId?: string;
}

interface Options {
    name: string;

    key?: string;

    id?: string;

    order?: number;

    label?: () => string;

    locale?: string;
}

interface Client {
    slots: {
        inject(name: string, register: () => Dispose): void;
        register(options: Options, component: React.ComponentType<SlotProps>): Dispose;
    };

    locale: {
        register(name: string, messages: typeof dictionaries): Dispose;
        bind(name: string): (key: string) => string;
    };

    layout: {
        selectPanel(id: string): void;
        panelInfo: {
            getSnapshot(): { activePanelId?: string };
            subscribe(listener: Dispose): Dispose;
        };
    };

    effect(setup: () => Dispose): void;

    inject(dependencies: string[], register: (context: ActivityContext) => void): void;
}

function Icon(): React.ReactElement {

    return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
        stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8v5a5 5 0 0 0 5 5h4M6 13a6 6 0 0 1 6-6h3" />
        <circle cx="6" cy="6" r="3" /><circle cx="18" cy="7" r="3" /><circle cx="18" cy="18" r="3" />
    </svg>;
}

class Integration {
    private readonly t: (key: string) => string;

    private readonly api: WorkbenchClient;

    private sessionId = '';

    public constructor(private readonly ctx: Client) {

        const { locale } = ctx;
        ctx.effect(locale.register.bind(locale, namespace, dictionaries));
        this.t = locale.bind(namespace);
        this.api = new WorkbenchClient(this.t);
    }

    public mount(): void {

        const { ctx } = this;
        ctx.effect(this.start.bind(this));
        this.slot({ name: 'main', key: panel }, this.home.bind(this));
        this.slot({ name: 'sidebar.panellist', id: panel, order: 20, label: this.t.bind(null, 'wbTitle') }, Icon);
        this.slot({ name: 'conversation.view', id: panel, order: 30, label: this.t.bind(null, 'bridgeView') },
            this.view.bind(this));
        this.slot({ name: 'conversation.session.header.actions', id: panel }, this.shortcut.bind(this));
        this.slot({ name: 'conversation.input.left', id: panel }, this.shortcut.bind(this));
        this.slot({ name: 'plugins.bundle.config', key: PACKAGE_NAME }, this.settings.bind(this));

        const activities = new Activities(this.api, this.t, this.open.bind(this));
        ctx.inject(['sessionPanelActivities'], activities.mount.bind(activities));
    }

    private start(): Dispose {

        const info = this.ctx.layout.panelInfo;
        const unsubscribe = info.subscribe(this.navigated.bind(this));
        return this.stop.bind(this, unsubscribe);
    }

    private navigated(): void {

        if (this.ctx.layout.panelInfo.getSnapshot().activePanelId !== panel) {
            this.sessionId = '';
        }
    }

    private stop(unsubscribe: Dispose): void {

        unsubscribe();
        this.api.dispose();
    }

    private slot(options: Options, component: React.ComponentType<SlotProps>): void {

        const { slots } = this.ctx;
        slots.inject(options.name, slots.register.bind(slots, { ...options, locale: namespace }, component));
    }

    private open(id: string): void {

        this.sessionId = id;
        this.ctx.layout.selectPanel(panel);
    }

    private shortcut({ sessionId = '' }: SlotProps): React.ReactElement {

        const text = this.t('bridgeView');

        return <button type="button" title={text} aria-label={text}
            style={{ display: 'inline-flex', padding: 4, background: 'transparent', border: 0,
                color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' }}
            onClick={this.open.bind(this, sessionId)}><Icon /></button>;
    }

    private settings(): React.ReactElement {

        return <><style>{workbenchStyle}</style><Installation api={this.api} t={this.t} sessionId="" /></>;
    }

    private home(): React.ReactElement {

        return this.view({ sessionId: this.sessionId });
    }

    private view({ sessionId = '' }: SlotProps): React.ReactElement {

        return <><style>{workbenchStyle}</style><Workbench sessionId={sessionId} api={this.api} t={this.t} /></>;
    }
}

export const inject = ['slots', 'locale', 'layout'];

export function apply(ctx: Client): void {

    new Integration(ctx).mount();
}
