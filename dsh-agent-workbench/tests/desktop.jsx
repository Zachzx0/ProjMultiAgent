import React from 'react';
import { createRoot } from 'react-dom/client';

const root = createRoot(document.getElementById('fixture'));
const registry = new Map();
const disposers = [];
let plugin;
let words;
let activity;
let language = 'zh';
let nativeViews = [];
let observed;
let release;
let activeSession = '';

function translate(key) {

    const text = words[language][key];

    if (!text) {
        throw new Error('Missing translation ' + key);
    }

    return text;
}

function nothing() {

}

function effect(setup) {

    disposers.push(setup());
}

function loader(id) {

    if (id !== 'react') {
        throw new Error('Unknown client module ' + id);
    }

    return React;
}

const ctx = {
    effect,
    get(name) {

        let service;

        if (name === 'uiWorkspace') {
            service = { openSession };
        }

        return service;
    },
    slots: {
        entries(name) {

            const entries = [registry.get(name)];

            if (name === 'conversation.view') {
                entries.push(...nativeViews);
            }

            return entries;
        },

        inject(name, register) {

            effect(register);
        },

        register(options, component) {

            if (registry.has(options.name)) {
                throw new Error('Duplicate registration');
            }

            registry.set(options.name, { options, component });
            return registry.delete.bind(registry, options.name);
        }
    },
    locale: {
        register(name, messages) {

            words = messages;
            return nothing;
        },

        bind() {

            return translate;
        }
    },
    layout: {
        selectPanel() {

            show('main');
        },

        panelInfo: { subscribe }
    },
    inject(keys, apply) {

        apply(ctx);
    },

    sessionPanelActivities: {
        register(provider) {

            activity = provider;
            return clearActivity;
        }
    }
};

function clearActivity() {

    activity = undefined;
}

function subscribe() {

    return nothing;
}

function show(slot = 'main', sessionId = '', locale = 'zh') {

    language = locale;
    const View = registry.get(slot).component;
    root.render(<View sessionId={sessionId} key={slot + sessionId + locale} />);
}

function load(entry) {

    if (entry.id !== '@local/dsh-agent-workbench') {
        throw new Error('Module name mismatch');
    }

    plugin = entry.factory(loader);
    plugin.apply(ctx);
    show();
}

function lifecycle() {

    root.render(null);

    while (disposers.length) {
        disposers.pop()();
    }

    if (registry.size || activity) {
        throw new Error('Resources left behind');
    }

    plugin.apply(ctx);
    show();

    return [...registry.keys()];
}

function inspect() {

    const errors = [];
    const sidebar = registry.get('sidebar.panellist').options;
    const panel = registry.get('main').options;

    if (sidebar.id !== panel.key || !sidebar.label()) {
        errors.push('Panel registration');
    }

    if (registry.get('plugins.bundle.config').options.key !== '@local/dsh-agent-workbench') {
        errors.push('Configuration slot');
    }

    for (const key of new Set([...Object.keys(words.zh), ...Object.keys(words.en)])) {
        if (!words.zh[key] || !words.en[key]) {
            errors.push(key);
        }
    }

    if (document.body.scrollWidth > window.innerWidth || document.querySelector('.awb').scrollWidth > innerWidth) {
        errors.push('Horizontal overflow');
    }

    return errors;
}

window.__ModuleLoader__ = { load };
function openSession(id) {

    activeSession = id;
}

function observe(sessionId) {

    observed = activity.observe(sessionId);
    release = observed.subscribe(nothing);
}

function resultReady() {

    const [item] = observed.getSnapshot();

    return Boolean(item && item.status === 'done');
}

async function openActivity() {

    const [item] = observed.getSnapshot();
    await item.action.onClick();
    release();

    return { text: item.text, action: item.action.kind };
}

function clickTab(event) {

    document.body.dataset.opened = activeSession + '/' + event.currentTarget.textContent;
}

function expandViews(event) {

    event.currentTarget.setAttribute('aria-expanded', 'true');
    const menu = document.createElement('div');
    menu.role = 'menu';
    const item = document.createElement('button');
    item.role = 'menuitem';
    item.textContent = 'fleet';
    item.onclick = clickTab;
    menu.append(item);
    document.body.prepend(menu);
}

function registerNative(sessionId) {

    const header = document.createElement('div');
    header.dataset.conversationTabs = '';
    header.dataset.awbSession = sessionId;

    for (const id of ['context', 'fleet']) {
        nativeViews.push({ options: { id, label: String.bind(null, id) } });
        if (id === 'fleet') {
            continue;
        }

        const tab = document.createElement('button');
        tab.role = 'tab';
        tab.textContent = id;
        tab.onclick = clickTab;
        header.append(tab);
    }

    const row = document.createElement('div');
    const more = document.createElement('button');
    more.setAttribute('aria-haspopup', 'menu');
    more.onclick = expandViews;
    row.append(header, more);
    document.body.prepend(row);
}

window.fixture = { show, inspect, lifecycle, observe, resultReady, openActivity, registerNative };
