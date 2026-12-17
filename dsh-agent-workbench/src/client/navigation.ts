interface ViewEntry {
    options: {
        id?: string;
        label?: () => string;
    };
}

interface Services {
    uiWorkspace?: { openSession(id: string): void };

    sidebarRight?: { openTab(kind: string): void };

    sidebarRightTabs?: { get(kind: string): unknown };
}

export interface NavigationContext {
    slots: {
        entries(name: string): Iterable<ViewEntry>;
    };

    get?<K extends keyof Services>(name: K): Services[K];
}

const sidebar = 'dsh-context';

export class Navigation {
    private frame = 0;

    public constructor(private readonly ctx: NavigationContext) {

    }

    public available(id: string): boolean {

        let bAvailable = Boolean(this.label(id));

        if (!bAvailable) {
            bAvailable = this.hasSidebar(id);
        }

        return bAvailable;
    }

    public open(sessionId: string, id: string): void {

        this.stop();

        if (this.ctx.get) {
            const workspace = this.ctx.get('uiWorkspace');

            if (workspace) {
                workspace.openSession(sessionId);
            }
        }

        this.reveal(sessionId, id, performance.now() + 2000);
    }

    public stop(): void {

        window.cancelAnimationFrame(this.frame);
    }

    private label(id: string): string {

        let label = '';

        for (const { options } of this.ctx.slots.entries('conversation.view')) {
            if (options.id === id) {
                if (typeof options.label === 'function') {
                    label = options.label();
                }

                break;
            }
        }

        return label;
    }

    private hasSidebar(id: string): boolean {

        let bAvailable = false;

        if (id === 'context') {
            if (this.ctx.get) {
                const tabs = this.ctx.get('sidebarRightTabs');

                if (tabs) {
                    bAvailable = Boolean(tabs.get(sidebar));
                }
            }
        }

        return bAvailable;
    }

    private reveal(sessionId: string, id: string, deadline: number): void {

        // DSH 的会话视图只公开带焦点请求的 openView。普通切换沿用宿主标签，避免改写持久化视图状态。
        const marker = document.querySelector<HTMLElement>(`[data-awb-session="${CSS.escape(sessionId)}"]`);
        let bOpened = false;

        if (marker) {
            if (marker.getClientRects().length) {
                bOpened = this.openView(id);
            }
        }

        if (!bOpened) {
            if (performance.now() < deadline) {
                this.frame = window.requestAnimationFrame(this.reveal.bind(this, sessionId, id, deadline));
            }
        }
    }

    private openView(id: string): boolean {

        const label = this.label(id);
        const tabs = document.querySelector<HTMLElement>('[data-conversation-tabs]');
        let bOpened = false;

        if (tabs) {
            if (label) {
                bOpened = this.select(tabs, 'tab', label);
            }
        }

        if (!bOpened) {
            if (this.hasSidebar(id)) {
                if (this.ctx.get) {
                    const right = this.ctx.get('sidebarRight');

                    if (right) {
                        right.openTab(sidebar);
                        bOpened = true;
                    }
                }
            }
        }

        if (!bOpened) {
            if (tabs) {
                if (label) {
                    bOpened = this.more(tabs, label);
                }
            }
        }

        return bOpened;
    }

    private more(tabs: HTMLElement, label: string): boolean {

        const row = tabs.parentElement;
        let bOpened = false;

        if (row) {
            const more = row.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');

            if (more) {
                if (more.getAttribute('aria-expanded') === 'true') {
                    const menus = document.querySelectorAll<HTMLElement>('[role="menu"]');

                    if (menus.length === 1) {
                        bOpened = this.select(menus[0], 'menuitem', label);
                    }
                } else if (!document.querySelector('[role="menu"]')) {
                    more.click();
                }
            }
        }

        return bOpened;
    }

    private select(root: HTMLElement, role: string, label: string): boolean {

        let bOpened = false;

        for (const item of root.querySelectorAll<HTMLButtonElement>(`button[role="${role}"]`)) {
            if (!item.getClientRects().length) {
                continue;
            }

            if (item.innerText.trim() === label) {
                item.click();
                bOpened = true;
                break;
            }
        }

        return bOpened;
    }
}
