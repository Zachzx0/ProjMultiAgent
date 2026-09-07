---
name: multi-agent-code-analysis
description: Analyze and explain an existing C++, Python, C#, TypeScript, or Go codebase with a director and specialist subagents, producing per-file annotated Markdown, project structure, Mermaid class/flow/sequence diagrams, evidence-backed logic call chains, optional 2D/3D HTML animations, and an ordered SUMMARY.md. Use for codebase analysis, repository comprehension, architecture mapping, call-chain tracing, or requests containing 项目分析、代码解析、通读代码、类图、流程图、时序图、调用链、逻辑推理链. Do not use for implementation-only fixes or a simple one-file explanation unless the user requests the multi-agent workflow.
---
# Multi-Agent Code Analysis

代码分析 v2 使用独立工作区 `code-analyses/<slug>/`、独立状态及 `code-analysis-handoff/v2`。
旧工作区明确拒绝，不迁移、不覆盖。语法索引优先，报告面向人阅读。

## 启动与派发

1. 按 [routing.md](references/routing.md) 选择阶段，恢复先检查状态和哈希。
2. 新运行读取 [model-routing.md](references/model-routing.md)，按原始基础模型和已确认阶梯解析角色；主线程薄转发，首个 Agent 为 code_analysis_director。模型无法保证时记录 unavailable。
3. Python 3 运行 scripts/init_analysis.py。默认 indexed；用户显式请求才选择 full 或 structural。源码始终只读。
4. 派发前读 [exchange.md](references/exchange.md)；生产契约读 [artifact-contracts.md](references/artifact-contracts.md)，阶段流程读 [workflow.md](references/workflow.md)。
5. 新 Agent 默认 fork_turns: "none"；内联目标、硬约束、相关输入引用、allowed_writes 和验收条件。模型解析详情只留运行清单。叶子不委派。

## 生产门禁

- 先冻结源码清单和分片；只分析首方纳入文件，排除生成、第三方、缓存、敏感内容和三类输出工作区。
- 每语言分片独占源码清单、语法索引、Markdown 和 manifest。每文件一条 file 记录；逐符号证据未知时标明 unknown。
- 类图查询类型关系；逻辑 Agent 查询入口和邻接证据，必要时回读源码。总控不吞全部语法报告。
- 候选链只列概况和代表证据；交互模式在候选集合后返回 AWAIT_CHAIN_SELECTION。主线程 follow up 同一 director。
- 选中后才深化逻辑链，冻结后生成流程图和时序图。逻辑链是程序调用、数据和状态证据，不是模型隐藏思维过程。
- 必需动画通过独立 animations 工作区调用；链目录只保存 animation-ref.json。不创建内嵌动画工作区。
- 三套 Skill 可通过目标原生 intake 互调；只调用当前交付所需能力。跨域失败和授权按 exchange 契约处理。
- SUMMARY.md 保留既有四节顺序与证据。由工具插入已有图表，模型只写综合叙述。

## 恢复与交付

原 owner 定向返修，复用未变化且已验收产物；完成通知只返回状态、task ID、短结论、receipt 引用和下一门禁。
运行 scripts/validate_analysis.py <workspace>，最终追加 --final；只有全部门禁通过才 complete。
请求用户输入时持久化 NEEDS_USER_CONFIRMATION 或 AWAIT_CHAIN_SELECTION、候选/选项和 next_action。
不执行源码、不安装被分析项目依赖、不提交或发布，除非另行授权。
