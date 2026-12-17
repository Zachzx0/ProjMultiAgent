import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

async function forward(params) {

  return window.forwardToServer(params);
}

async function mount() {

  const frame = document.getElementById('hub');
  const bridge = new AppBridge(null, { name: 'isolated-test', version: '1' }, { serverTools: {} }, {
    hostContext: { theme: 'dark' },
  });
  window.setHubContext = bridge.setHostContext.bind(bridge);
  bridge.oncalltool = forward;
  const transport = new PostMessageTransport(frame.contentWindow, frame.contentWindow);
  await bridge.connect(transport);
  frame.srcdoc = await window.readApp();
}

void mount();
