# ChatManager 0.5.3 桌面端显示与重连

2026-12-25 · [需求首页](README.md) · [使用流程与原有验证边界](phase5-verification.md)

## 如何打开

1. 关闭旧面板。在 Codex 新会话中选择 ChatManager，输入「打开 ChatManager 面板」。从对话调用时，插件优先申请内嵌卡片。确认面板页脚显示 0.5.3。
2. 从插件侧栏直接打开时，Codex 可能保留全屏界面及底部「Do anything」。如果标题栏有「对话内显示」，点它可申请切回卡片。窄屏时只显示图标。宿主限制切换时，当前会话和未发送草稿保持原样。
3. 与所选需求有关的讨论、计划和执行指令请在 ChatManager 会话内输入。外层输入框由 Codex 处理，插件不会监听其中的文字。

OpenAI 的[全屏界面说明](https://developers.openai.com/plugins/concepts/ui-guidelines#fullscreen)保留系统输入框。[显示模式约定](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#display-modes)区分从对话调用和从固定入口直接打开。插件可以声明偏好，最终显示方式由宿主决定。

## 界面与连接

- 全屏时使用宿主报告的[遮挡区域](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#occluding-rects)，在输入框上缘再留 8 像素。安全区与遮挡高度取较大值。明确报告无遮挡时取消额外留白。全屏宿主没有提供位置时按单行输入框保留 78 像素，旧版宿主的多行输入框仍可能超出这段空间。
- 从宽屏缩到 780 像素以下时，固定需求列表自动收起。用菜单重新打开抽屉，返回宽屏时恢复原先展开的分支。会话操作区、右键菜单、计划弹窗和验收抽屉均使用可用高度。
- 截图中的 0.5.1 面板需要协议 3，旧验收窗口启动的后台仍是协议 1。本机已经完成备份和升级。若其他环境仍提示旧后台，重载旧的 VS Code 扩展窗口并关闭旧面板。没有旧客户端连接后，等后台空闲退出，再在新版面板点「重新连接」。如果提示后台较新，应先更新客户端。无需清空本地数据。
- 连接失败后只维持面板有效期，等待手动重连。重连不会重发旧消息、自动授权项目或恢复队列。已暂停的任务仍需核对并手动继续。

## 验证记录

本机 Codex 插件及独立的 VS Code 验收配置均为 0.5.3。已比对实际安装的界面、入口和后台文件。默认数据目录的项目列表请求成功。两个独立 VS Code 测试窗口与 Codex 随附服务在隔离项目中完成跨端同步。

使用 [显示测试](../../tests/chatmanager/display.mjs) 加载正式插件资源，测试程序模拟宿主的显示请求与浮层，使用临时项目和合成任务。验证了旧后台拒绝后在同一面板重连、宿主拒绝切换、草稿保留、355 像素窄屏、360 像素高的卡片、计划确认和手动验收。**以下图片为模拟外层的测试截图，实际 Codex 桌面窗口的显示偏好和遮挡位置仍需目视确认。**

[对话内卡片](../../dist/chatmanager/evidence/0.5.3/card.png) · [全屏避让](../../dist/chatmanager/evidence/0.5.3/fullscreen.png) · [窄屏](../../dist/chatmanager/evidence/0.5.3/narrow.png) · [验收抽屉](../../dist/chatmanager/evidence/0.5.3/review.png)

在仓库中运行 `npm run chatmanager:display` 可重现模拟宿主测试。使用 Codex 桌面版随附的服务验证插件入口时，将 `CHATMANAGER_CODEX_BIN` 指向随附的 `codex.exe`，运行 `node tests/chatmanager/display.mjs --native`。界面的外层仍由测试程序提供。

[VS Code 安装包](../../dist/chatmanager/chatmanager-0.5.3.vsix) · [Codex 本地插件包](../../dist/chatmanager/chatmanager-desktop-0.5.3.zip) · [VS Code 本机验收入口](../../dist/chatmanager/ChatManager-0.5.3-VSCode.lnk)
