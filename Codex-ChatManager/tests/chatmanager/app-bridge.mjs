import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

const frame = document.getElementById('panel');
let appearance = window.initialAppearance ?? {
  theme: 'dark', displayMode: 'fullscreen', safeAreaInsets: { top: 0, right: 0, bottom: 78, left: 0 },
};
const host = new AppBridge(null, { name: 'chatmanager-test-host', version: '1' }, { serverTools: {} }, {
  hostContext: appearance,
});

function setAppearance(context) {

  appearance = context;
  host.setHostContext(context);
}

async function changeDisplay({ mode }) {

  if (!window.bKeepDisplay) {
    setAppearance({ ...appearance, displayMode: mode, 'openai/occludingRects': [] });
  }

  return { mode: appearance.displayMode };
}

function recordSize({ height }) {

  window.requestedHeight = height;
}

async function forward(request) {

  return window.forwardToDesktop(request);
}

async function show() {

  const result = await window.forwardToDesktop({ name: 'open_chatmanager', arguments: {} });
  await host.sendToolInput({ arguments: {} });
  await host.sendToolResult(result);
}

async function mount() {

  host.oncalltool = forward;
  host.oninitialized = show;
  host.onrequestdisplaymode = changeDisplay;
  host.onsizechange = recordSize;
  window.shutdownPanel = host.teardownResource.bind(host, {});
  window.setAppearance = setAppearance;
  const channel = new PostMessageTransport(frame.contentWindow, frame.contentWindow);
  await host.connect(channel);
  frame.srcdoc = await window.chatmanagerHtml();
}

void mount();
