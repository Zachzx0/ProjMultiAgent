# 多 Agent 代码分析工作流

## 阶段 1：入口、模型与范围

主线程把用户 prompt、原始基础模型、已确认的有序模型阶梯和源码地址放入自包含任务包，以级别 1 的实际模型启动 code_analysis_director。总控展示以下内容：

- 源码根目录和输出工作区；
- 纳入的模块、语言、测试与配置范围；
- 默认排除规则；
- 用户重点；
- 角色偏移、实际模型、封顶状态；
- interactive 或 autopilot 模式，以及动画策略。

interactive 模式等待一次合并确认。用户已经给出全部信息并要求直接开始时记录 decisions.md 后继续。

“项目地址”默认指已经存在的本地目录。若用户给出远程 URL，总控先返回 NEEDS_USER_CONFIRMATION，说明将发生的网络访问、落盘位置和 revision/commit；只有获得该动作的明确授权并固定源码 revision 后，才由主线程取得只读快照，再把本地快照路径交给本工作流。不要让语法 Agent 自行下载仓库。

跨 Skill intake 可从最早缺失阶段执行，已接受的冻结链不重复分析。

Agent 的 workspace-write 是落盘分析产物所需的运行权限，任务包中的 allowed_writes 仍属于需要强制核对的软边界。每个任务前后都校验规范化输出路径留在 code-analyses/<slug>/，并校验源码快照哈希未被修改；发生越界或源码变化立即 BLOCKED，不能用提示词承诺冒充文件系统隔离。

## 阶段 2：盘点与冻结分析计划

总控只读扫描源码，生成 inventory/project-tree.md 和 inventory/files.json。至少记录每个候选文件的源码相对路径、语言、大小、行数、哈希、纳入状态、排除理由、目标语法报告路径和分片 ID。先做内容级敏感项筛查；疑似包含私钥、令牌、口令或连接串的文件标为 sensitive_skipped，只记录类型和结构作用，不把秘密值复制到 prompt、Markdown、图示或动画。

默认排除：

- .git、.agent-cli、code-analyses、novels、animations、缓存、日志、覆盖率、临时目录。
- node_modules、vendor、虚拟环境、包管理缓存等第三方依赖；
- build、dist、bin、obj、target 等构建产物；
- 二进制、归档、压缩、minified、自动生成和 vendored 文件；
- 密钥、令牌、.env 与其他不应进入分析产物的敏感文件。

排除必须记录，不能只靠 glob 静默丢弃。输出目录必须从源扫描中排除，防止递归分析自己。若出现不支持语言、范围极大或疑似敏感源码，interactive 模式在派发前让用户确认冻结计划。

## 阶段 3：语法分析分片

先按语言分池，绝不让一个语法 Agent 混合语言。合格文件数为 n 时，初始实例数为：

    min(6, max(1, ceil(n / 20)))

随后按目录或模块局部性分组，并用有效行数、符号数、泛型或模板复杂度平衡。目标分片约 2,000–4,000 有效行；超过约 2,000 行或符号异常多的文件可单独成片。实例数只决定任务总数，不要求同时运行。

全局活跃叶子数不得超过“运行时可用并发槽 - 主线程 - 总控”。按语言轮转排队，避免大语言池饿死小语言池。每个源文件只属于一个分片，每个输出路径只属于一个 Agent。

默认 annotation_mode 为 indexed：逐文件短报告配合 syntax/index/<shard-id>.jsonl；下游查询符号而非整份报告。只有 full 模式才复制完整源码并给出对应注释。超大文件可以在同一 Markdown 内分段，但不能静默省略；用户选择 structural 时才允许只引用关键片段。任何推断都与已证实事实分开。

覆盖门要求所有 included 且 supported 的源文件恰好对应一份有效报告，报告中的源哈希仍匹配。失败分片可定向重试一次；仍失败时记录 partial 并请求用户决定，不能伪造成功。

## 阶段 4：类图与逻辑候选

冻结语法产物后，class_diagram_renderer 与多个 logic_analyst 候选任务可以并行：

- 类图 Agent 查询目录清单和符号索引的相关类型、关系；证据不足才回读相关语法报告，生成 diagrams/class-diagram.md；大型项目可另写 diagrams/modules/*.md，但总览必须存在。
- 逻辑候选按入口点、子系统、依赖簇或用户重点分片。每个 Agent 可读全局索引，只深读负责范围，写 logic/candidates/<task-id>.md。
- 最后用一个级别 3 的 logic_analyst 基于候选概况和代表证据合并、去重、必要交叉核验并分配稳定 LC-001、LC-002 等 ID，输出 logic/reasoning-chains.md。

逻辑链描述应用程序的调用、控制、数据、状态、错误和并发顺序；不得生成模型内部思维过程。证据不足的边只可标为 inference，并给出置信度。

## 阶段 5：逻辑链选择门

总控向用户展示每条候选链的 ID、一句话理解、入口与结果、重要性、证据强度、复杂度和推荐理由。

- interactive：等待用户选择细分链；总控推荐的重要链与用户选择链取并集。
- autopilot：自动选择用户重点、所有 critical 链和按重要性排序的其他链，总数默认不超过 5；用户明确要求全部时例外。

选择结果写入 logic/selection.json 和 state/run-state.json。未选择候选仍保留在 reasoning-chains.md，不生成无用图示。

## 阶段 6：深化、图示与动画

每条入选链先由级别 3 的 logic_analyst 生成 logic/chains/<LC-ID>/chain.md。每个步骤必须链接源码证据或逐文件语法报告。

chain.md 冻结后，可并行启动：

- flowchart_renderer → flowchart.md；
- sequence_diagram_renderer → sequence.md；
- 按需 html_animation_director → 独立 animations/<slug>/dist/index.html；调用与外部结果登记按 exchange.md。链目录只保存 animation-ref.json，不再内嵌动画目录。

流程图表达分支、状态和数据路径；时序图表达参与者间的时间顺序、同步、异步、重试和返回。两种图都生成，除非用户明确取消；没有意义的参与者或边不能为了填满图而虚构。

动画策略：

- always：用户强制要求，必须生成；
- never：不生成；
- auto：复杂状态机、多个并发参与者、动态数据传播、静态图明显拥挤或空间关系本身重要时生成。

auto 默认 2D。只有空间深度、三维拓扑、图形渲染、机器人或物理运动使第三维承载信息时才用 3D。动画决定和理由写入 chain.md。

## 阶段 7：汇总、校验与恢复

总控检查源哈希、文件覆盖、Mermaid 类型、相对链接、动画离线性和用户选择，再按 artifact-contracts.md 生成 SUMMARY.md。只有 scripts/validate_analysis.py <workspace> --final 通过后才能把状态设为 complete。

每次阶段转换更新 state/run-state.json 的 phase、completed_gates、next_action、失败和用户决策。恢复时按 task_id、输入哈希与输出哈希复用未变化产物；源快照或冻结范围变化时创建新的 slug 或明确的新版本，不覆盖旧报告。
