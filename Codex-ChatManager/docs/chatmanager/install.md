# 安装 ChatManager 0.6.1

两个入口共用本机后台，可以单独安装。请先在终端运行 `node --version`，确认已安装 Node.js 24.15 或更高的 24.x 版本。使用真实模型还需先登录对应的命令行工具。

## Codex 桌面端

将 `chatmanager-desktop-0.6.1.zip` 解压到固定目录，保留隐藏的 `.agents` 和 `plugins` 文件夹。在解压根目录运行以下命令。

```sh
codex plugin marketplace add .
codex plugin add chatmanager@chatmanager-local
codex plugin list --marketplace chatmanager-local --json
```

确认已启用的版本为 0.6.1。在新的本地会话中选择 ChatManager，输入「打开 ChatManager 面板」。在面板内选择并授权一个可信的测试目录。

## VS Code

在 VS Code 1.110 或更高版本中打开扩展视图，在更多操作菜单中选择「从 VSIX 安装」，选取 `chatmanager-0.6.1.vsix`。重载窗口，打开可信的本地文件夹，运行「ChatManager: 打开会话面板」。多根工作区按文件夹分别展示。

## 初次核对

两端选相同目录，核对页脚后台编号。新建一个需求，先不选模型，输入一条测试消息，在另一端打开同一讨论。点「项目代码与 Git」，在相对路径留空时搜索一段已知文字，点击文件及行号查看源码，点「返回搜索结果」可重新查询。浏览不会写入工程。

Windows 默认检查 Codex 的 npm 安装位置、用户本地 bin 和桌面版安装目录。Antigravity 默认检查用户目录下的 `.gemini/bin/agy.exe`。其他安装位置可通过启动后台的环境变量 `CHATMANAGER_MODEL_CODEX` 或 `CHATMANAGER_MODEL_AGY` 指定可信程序的绝对路径。显式指定的程序不可用时不会换用别的程序。

选模型后会将相应材料发给所选工具并使用账号额度。先在临时工程验证。文件写入、验收、编译测试、提交和推送需要分别核对。项目命令使用本机账户权限。

## 更新和卸载

关闭旧面板和旧扩展窗口，等待原后台空闲退出约 60 秒。原市场目录保持不变时，解压新版到原位置，重新执行安装插件命令。若更换目录，请先用下方命令移除旧登记，再在新目录安装。VS Code 直接从新版 VSIX 安装。更新后核对页脚版本。

```sh
codex plugin remove chatmanager@chatmanager-local
codex plugin marketplace remove chatmanager-local
```

VS Code 在扩展视图中卸载。卸载不清除本机需求库。不要删除 Codex 的原生数据目录。
