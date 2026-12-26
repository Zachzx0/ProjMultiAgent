# ChatManager 0.6.1 验证记录

2026-12-26 · Windows x64 · Node.js 24.16.0 · pnpm 10.32.1 · VS Code 1.132.0 · Codex CLI 0.180.0-alpha.5.1

**Codex 的讨论、计划、执行和项目查询已通过本机测试。** VS Code 使用真实的扩展开发窗口。桌面端通过 Codex 随附服务加载正式插件资源，自动化页面承载面板。实际 Codex 桌面应用中的完整点击流程仍待核验。本机未找到 Antigravity CLI，真实 Antigravity 调用和跨工具接力未通过本轮实测。历史验证见 [0.5.1 记录](phase5-verification.md)。

## 本轮修复

| 场景 | 复现情况 | 复测 |
| --- | --- | --- |
| Windows 桌面版 Codex | 终端已登录，0.6.0 却提示未找到程序 | 识别本机桌面版的版本目录，忽略空目录。只在已知安装目录内按 PATH 排序。手动指定无效程序时返回错误 |
| 搜索打开的文件 | 文件路径被当成目录，提示「请指定项目内的目录」 | 只返回该文件的匹配行，支持从结果跳转、按原条件重新搜索并引用内容 |
| 长文件续读 | 长结果先截断，末尾的续读起点也会丢失 | 以完整行分页，检查 370 行中文样例无缺行。单行超长明确提示，下一段从后续行开始 |
| 模型验证超时 | 原脚本在真实查询已经返回、第二次请求仍处理答案时结束 | 单独调整验收脚本的等待时间，服务单次调用上限仍为五分钟。保留手动取消和失联核对 |

[安装与更新](install.md) · [操作说明](project-access.md) · [355 像素搜索](../../dist/chatmanager/evidence/0.6.1/narrow-search.png) · [窄屏翻页](../../dist/chatmanager/evidence/0.6.1/narrow-page.png) · [VS Code 行号跳转](../../dist/chatmanager/evidence/0.6.1/vscode-page.png)

## 真实模型与本机数据

模型为本机返回的默认 Codex 模型 `gpt-6.3-astra`，模式 `default`，强度 `low`。下表记录业务轮次编号前八位。一轮可包含多次模型请求，不能用轮次数估算计费请求数。输入来自临时项目，自动化验收仅对两个测试文件生效。

| 入口 | 讨论 | 计划 | 执行 | 实际核对 |
| --- | --- | --- | --- | --- |
| VS Code | `7f509337`、`29a93d2e` | `96bf3ee1` | `4033f05f` | [写入前预览](../../dist/chatmanager/evidence/0.6.1/vscode-single-approval.png)，文件内容为 `CM-VSCODE-SINGLE` |
| Codex 插件桥接面板 | `0c24ec6f`、`1d30d0a8` | `71a6d17d` | `f5253d1f` | [写入前预览](../../dist/chatmanager/evidence/0.6.1/desktop-single-approval.png)，文件内容为 `CM-DESKTOP-SINGLE` |
| 后台项目查询 | `0841fb2b` | `3f86b4ae` | `9dd45d70` | 每个阶段均读取随机文件，查询状态与分支，回复包含对应完整标记和 `main`。无项目运行记录 |

两端都先取消执行，再仅选择 T02。授权前文件不存在，批准后按字节核对文件内容并点击验收。回读隔离数据库确认每个任务只有一次执行尝试。两项执行的请求时间重叠 114,569 毫秒。单独的取消测试得到工具确认的「已暂停」。真实模型测试在本轮开发期间进行，最终安装包另跑不消耗模型额度的回归。

VS Code 截图曾显示主面板已验收、树仍待验收。用[同步测试](../../tests/chatmanager/review-sync.mjs)复测，重启后先阻止直接验收，手动继续并再次核对，单次观察到侧栏晚约 311 毫秒更新，随后两个看板一致。[同步后截图](../../dist/chatmanager/evidence/0.6.1/review-sync.png)

## 本机回归

- TypeScript、项目规则扫描、现有 5 个测试文件的 17 项基础测试和 Git 空白检查通过。基础测试与下列 ChatManager 脚本分开统计。
- [统一验证入口](../../tests/chatmanager/verify.mjs)核对 ZIP、VSIX 和构建目录的界面、服务、入口与声明。11 组本地脚本覆盖配置、迁移、需求树、祖先范围、并行任务、验收和返工、异常退出、恢复、跨端冲突、项目操作、窄屏与遮挡。
- 7 组宿主脚本覆盖独立安装、模型入口隔离、面板通信、显示、VS Code 多根工作区与重开、项目操作及验收同步。原生服务向模拟模型暴露公开入口，未暴露面板内部工具或私有元数据，6 次无效操作均被拒绝。
- 临时工程实际运行 TypeScript 编译、npm 测试、失败和中断。只提交选中文件，保留其他暂存内容，推送只指向本机测试裸仓库。另测了首次提交、嵌套目录、部分暂存拦截及旧预览失效。[测试输出](../../dist/chatmanager/evidence/0.6.1/project-tests.png) · [提交预览](../../dist/chatmanager/evidence/0.6.1/project-commit.png) · [推送预览](../../dist/chatmanager/evidence/0.6.1/project-push.png)
- 独立配置中安装 Hub 0.3.0，安装 ChatManager 0.6.0，升级至 0.6.1，再卸载 ChatManager。Codex 与 VS Code 均保留原 Hub 登记及所核对的清单文件。没有改动日常宿主配置。

## 复测命令

在 `Codex-ChatManager` 下运行。需要本机 Git、Node.js、pnpm 和 Chromium、Chrome 或 Edge。仅需本机脚本时去掉 `--hosts`。宿主测试会打开独立 VS Code 窗口，主动等待一次后台空闲退出。识别不到程序时，测试可用 `VSCODE_BIN` 和 `CHATMANAGER_CODEX_BIN` 指定可信的绝对路径。

```powershell
pnpm install --frozen-lockfile
pnpm run check
pnpm run check:rules
pnpm test
pnpm run chatmanager:verify --hosts
```

共存测试还需要在本机保留 0.6.0 的原版 VSIX 与桌面 ZIP。目录内只有新版时请先准备旧包。

```powershell
pnpm run pack
$env:CHATMANAGER_PREVIOUS_VERSION = '0.6.0'
pnpm run chatmanager:coexist
```

以下命令会发送合成测试内容并消耗真实模型额度。若要用 Antigravity，请先安装并登录该工具，再将 `--only Codex` 换成 `--only Antigravity`。双工具可用时，去掉 `--only Codex` 可按原验收计划运行两种工具。

```powershell
node tests/chatmanager/project-live.mjs --live --only Codex
node tests/chatmanager/live.mjs --live --only Codex
node tests/chatmanager/tools.mjs --live --cancel
```

安装包与本机截图保存在 `dist/chatmanager`，不随源码提交。自动化产生的隔离工程在 `.sandbox`。正式签收前，仍需在 Codex 桌面应用内核对全局入口和会话入口、输入框遮挡、跨端授权与验收，以及真实 Antigravity 流程。
