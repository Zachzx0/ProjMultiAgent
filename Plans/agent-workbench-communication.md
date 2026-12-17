# Agent Workbench 通信方式与 Token 优化计划

2026-12-14 · 适用于 Agent Workbench 工具和 DeepSeek Harness 插件

**建议保留本地文件交接，先减少重复送给模型的材料，再试验常驻进程。** 当前以本机协作为主，暂缓接入跨服务协作协议。本文依据工程源码和协议文档整理，尚未用真实模型测量节省比例或提速幅度。

## 协议选择

| 方案 | 在工作台中的作用 | 对 Token 和耗时的影响 | 建议 |
| --- | --- | --- | --- |
| 本地正文与文件路径 | 工作台按模型能力直接发送正文或提供文件路径 | 按需读取可以减少输入。若仍读取全文，可能多一次工具调用 | 保留，优先优化材料范围 |
| [Agent Client Protocol（ACP）](https://agentclientprotocol.com/get-started/architecture) | 工作台通过标准接口调用编程 Agent，同一连接可承载多个独立会话 | 保持进程运行有机会减少启动等待。协议本身不压缩模型输入 | 选一个支持该协议的 Agent 试验 |
| [Agent2Agent（A2A）](https://a2a-protocol.org/latest/topics/key-concepts/) | 独立服务之间发现能力、委派任务、跟踪状态和交付成果 | 可传文件引用或结构化数据，实际用量仍取决于模型读取的内容 | 需要跨机器或跨框架委派任务时再评估 |

本文的 ACP 指 Agent Client Protocol。IBM 的同名协议 Agent Communication Protocol [已并入 A2A](https://research.ibm.com/projects/agent-communication-protocol)。

## 当前工程的开销

[桌面插件与网页共用本机后台](../dsh-agent-workbench/README.md#L5)，[模型也由工作台统一调用](../dsh-agent-workbench/README.md#L37)。两端可以共用同一套优化。

### 重复传递材料

[每轮组装材料的逻辑](../agent-workbench/server/turn.ts#L79)会带上需求、当前方案、已有成果、改动、适用的复审意见、追加指令和修复日志等字段。[主办可以续接原会话](../agent-workbench/server/turn.ts#L100)，续接时仍会重新组装材料。复审另开独立会话，不接收同轮其他复审成员的意见。

[默认模板](../agent-workbench/server/cli/templates.ts#L170)中，Codex 通过标准输入接收正文。Antigravity 使用位置参数，工作台会[把材料写入临时文件并传入路径](../agent-workbench/server/turn.ts#L174)，避免正文出现在进程参数中或超过命令行长度限制。

举例来说，假设一份方案包含 10,000 个 Token。直接发送全文、传路径后读完全文、通过协议交付相同全文，模型都要处理约 10,000 个正文 Token。若某一步只需摘要和两个章节，合计 2,000 个 Token，该步才少读约 8,000 个。示例未计工具调用、历史消息和缓存，也不适用于必须逐项核对全部改动的复审。

### 重复启动进程

每轮由 [runCli](../agent-workbench/server/cli/runner.ts#L91) 调用 [executeCaptured](../agent-workbench/server/cli/process.ts#L444)，最终通过 [spawn](../agent-workbench/server/cli/process.ts#L431) 启动子进程。即使沿用原会话编号，仍要启动命令行程序。

一位主办和三位复审成员一次通过方案与成果复审时，制定方案、方案复审、执行方案、成果复审分别启动 1、3、1、3 次，共 8 次。这个例子不含模型验证、返工和自动修复。工作台[最多同时调度四位成员](../agent-workbench/shared/agents.ts#L12)，因此 8 次启动不等于串行等待 8 次。

## 建议实施顺序

### 第一阶段　减少重复输入

1. **按阶段选取材料。** 制定方案时提供需求和约束，执行时提供已通过的方案与必要项目材料。独立复审仍须拿到完整评判依据，并能逐项核对当前候选的全部改动。
2. **主办续接时只补充变化。** 确认原会话可用且持有同一版本后，再只发送新增指令、复审意见和发生变化的材料。新会话、恢复失败或版本不明时重新提供完整必要材料。
3. **提高提示缓存复用机会。** 当前每轮[随机生成校验码 `proof`](../agent-workbench/server/turn.ts#L270)，并在材料前部发送。对支持重复前缀缓存的模型，可将稳定内容前置，随机校验码和动态字段后置，保留原有校验。缓存可能降低费用和处理时间，输入总量仍需单独统计。参见 [OpenAI 提示缓存说明](https://developers.openai.com/api/docs/guides/prompt-caching)。

### 第二阶段　减少进程启动等待

在工作台后台增加可选的 ACP 调用方式。对支持的 Agent 复用进程和连接，主办按需续接，复审保持独立会话。保留现有命令行调用方式，逐个核实提供商、实际模型、只读权限、中断和[会话恢复能力](https://agentclientprotocol.com/protocol/v1/session-setup)。不改变任务恢复、版本校验、复审和人工采纳流程。

```mermaid
flowchart TD
    Web[工作台网页] --> Server[工作台后台]
    Plugin[DeepSeek Harness 插件] --> Server
    Server --> Scheduler[任务调度与复审管理]
    Scheduler --> Context[按阶段准备材料]
    Context <--> Storage[本地成果与版本存储]
    Context --> Adapter[统一调用入口]
    Adapter --> ACP[ACP 常驻进程]
    Adapter --> CLI[现有命令行调用]
    Adapter -. 未来按需扩展 .-> A2A[A2A 远程服务]
```

## 如何验证收益

固定任务、项目版本、模型、推理强度、成员顺序和复审要求，分别测试现有实现、仅精简材料、精简材料并复用进程三种情况。每组重复执行，区分首次启动和进程已运行的情况。

| 验证目标 | 对比指标 |
| --- | --- |
| 模型是否少读了内容 | 各阶段与整个任务的输入、输出 Token，另列缓存命中量和实际费用。提供商未返回的数据标记为未知 |
| 用户是否更快拿到结果 | 进程启动耗时、首次有效输出等待时间、任务总耗时、工具调用次数和返工轮数 |
| 协作质量是否保持 | 复审能否发现预设问题，是否完整核对改动，主办与复审会话是否隔离，中断恢复与版本校验是否正常 |

先验证材料精简能否在保持复审质量的前提下降低用量，再根据启动耗时占比和实测总耗时决定是否扩大 ACP 接入范围。
