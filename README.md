# 多 Agent 工作流与 CLI 插件

代码分析 v2、小说 v3 与 HTML 动画 v2 分别写入 `code-analyses/`、`novels/`、`animations/`，保留独立的模型路由、状态和校验器。三套工作流及日常开发均可按需调用已注册的外部 CLI。只用原生 Agent 时无需配置。

## 初始化与调用供应商

在本项目中可直接这样说。

```text
使用 $agent-cli 初始化 agy 和 reviewer，只注册这两个 CLI。
reviewer 在 C:\Tools\reviewer.exe，支持标准输入和纯文本输出。

使用 $agent-cli 列出本项目已注册的插件。

用 reviewer 复核本次分页修复。只允许发我附上的测试用例和相关 diff。
这次复核是必需项。请由本地核实发现，不要提交。
```

主会话先核对目标和调用方式，按「指定的本地模板 → 同名内置模板 → 生成文本插件」选择配置。注册目录为 `.agent-cli/plugins/`，每个 CLI 一份 JSON。内置 `agy` 使用结构化事件协议，通用插件支持文本或 JSON。配置文件与运行候选由 Git 忽略。初始化不启动或安装 CLI，也不继承任何外发授权。

外部任务经 [agent-cli](.agents/skills/agent-cli/SKILL.md) 统一预览和调用。只传本次已授权的材料。结果存入对应工作区的 `.agent-cli/candidates/`，由本地作者和审核者核验，可选调用失败时明示并继续，必需调用失败时暂停。配置格式、模型、超时、授权范围及命令见[插件接口](.agents/skills/agent-cli/references/plugins.md)。

## 开发与设计讨论

新增和改动的代码、测试与示例遵循[项目编码规范 R1–R15](docs/coding-rules.md)。审查只针对本轮差异和相关调用方。请求设计讨论或关键行为有歧义时启用 [discuss-code-design](.agents/skills/discuss-code-design/SKILL.md)。从一条可验证的业务场景出发，先查调用方，给出最小方案，每轮只解决一个关键选择。行为明确时可直接实施。

## 小说工作流

小说由主线程担任总控，按需调度大纲、人物、对白、环境、研究、整合、连续性与审核 Agent。正式章节按大纲先行、逐章生产、逐章审核的顺序推进。

### 核心流程

```mermaid
flowchart LR
    U[用户设定] --> D[总控 novel_director]
    D --> O[大纲 outline_writer]
    O --> OR[大纲审核 review_editor]
    OR -->|返修| O
    OR -->|通过| P[冻结 Chapter Packet]
    P --> L1[人物 character_writer]
    P --> L2[对白 dialogue_writer]
    P --> L3[环境 environment_writer]
    P --> L4[按需研究 research_curator]
    L1 --> I[章节整合 chapter_integrator]
    L2 --> I
    L3 --> I
    L4 --> I
    I --> C[连续性 continuity_editor]
    C --> R[逐章审核 review_editor]
    R -->|定向返修| L1
    R -->|定向返修| L2
    R -->|定向返修| L3
    R -->|通过| A[批准章节与正史台账]
    A -->|下一章| P
```

大纲产物同时包含 Markdown 层级大纲和 Mermaid 时序图、流程图、脑图、人物关系图。每一章开工前，大纲写手会生成冻结的任务包，明确读者当前能看到的环境、动植物与死物、人物正在做什么、目的是什么、刚刚做过什么，以及对白的信息边界。

## 写手分工

| 层级 | Agent | 主要职责 |
| --- | --- | --- |
| 总控 | `novel_director` | 判断进程、选择最小 Agent 集合、派发任务、维护门禁与恢复点 |
| 规划 | `outline_writer` | 讨论走向、编写大纲和图、生成逐章导演任务包 |
| 细节 | `character_writer` | 人物背景、性格、动机、动作、表情、内心与弧光 |
| 细节 | `dialogue_writer` | 对白、潜台词、角色声线、打断与沉默 |
| 细节 | `environment_writer` | 场景白描、空间、感官、动植物/物件、氛围与旁白 |
| 研究 | `research_curator` | 复杂或跨工种资料检索、来源台账、可复用技法整理 |
| 整合 | `chapter_integrator` | 按节拍融合各层正文，消除拼接感，不擅改正史 |
| 校验 | `continuity_editor` | 时间、位置、物件、知识、关系、世界规则与伏笔连续性 |
| 审核 | `review_editor` | 按 0–10 严苛度审核大纲与每章，输出定向返修单 |

## 快速使用

在 Codex 中打开本目录，然后直接说：

```text
使用 $multi-agent-novel，写一部 30 章的近未来悬疑小说。
主角是失去部分记忆的海洋测绘师，第三人称限知，审核等级 8。
先和我讨论大纲，不要直接写正文。
```

常用提示：

- `继续上次的项目，从 state/run-state.yaml 的 next_action 恢复。`
- `只修改第二卷大纲，并重新生成事件流程图和人物关系图。`
- `写下一章，审核等级保持 7；审核不过就定向返修。`
- `自动写完第 4–6 章，无需逐章向我确认，但每章必须审核。`
- `把第三章对白重写得更克制，不改人物动机和环境动作。`

默认是交互模式：大纲通过 Agent 审核后仍等待用户批准。提示中包含“自动写完、直接继续、无需确认”等明确意图时，才进入自动推进模式；遇到会改变核心设定的选择仍会暂停询问。

## 审核等级

`review_level` 控制文学质量审核的深度，不是质量分数。审核员另给出 0–100 的质量得分。

| 等级 | 行为 |
| ---: | --- |
| 0 | 不做可选文学质量批评，只留下 `pass_through` 记录 |
| 1–3 | 轻量检查明显合理性、可读性和连续性问题 |
| 4–6 | 标准逐章编辑，默认等级为 6 |
| 7–8 | 严格核查因果、声线、伏笔、跨章连续性和事实 |
| 9–10 | 接近出版级的逐单元审查与多轮返修 |

任何等级都不会关闭四项硬闸门：法律、平台安全、版权和用户硬约束。等级 0 只是“不做可选质量审核”，并不代表可以绕过必要保护。

## 自动成长

大纲、人物、对白和环境写手按任务读取自己 guide 的相关条目。只有发现会影响当前任务的明确知识缺口时才联网学习；学习结果以可迁移规则、常用语法/话术模式、描写词库和原创例句沉淀，同时在 `research/sources.yaml` 记录来源、访问日期、适用范围、可信度与事实/灵感类型。

系统不会建立受版权保护作品的长篇“美词美句摘抄库”，也不会通过密集摘抄复刻在世作者风格。网络不可用时会记录降级状态并继续写作，关键事实标为待核验。

## 项目结构

```text
.codex/agents/                         项目级自定义 Agent
.agents/skills/multi-agent-novel/      可自动发现的项目级 skill
  SKILL.md                              总控入口
  references/                          流程、路由、成长、审核与数据契约
  assets/novel-template/               新小说工作区模板
  scripts/                             初始化、审核门禁、完整性验证
novels/<slug>/                          每部小说的持久化工作区（运行时创建）
```

手动初始化不是必须的；skill 会在新项目开始时调用脚本。也可以自行运行：

```powershell
$novelPython3 = "C:\path\to\python3.exe" # 替换为已用 --version 确认为 Python 3 的路径；Codex 会自动解析内置 Python
& $novelPython3 --version
& $novelPython3 .agents/skills/multi-agent-novel/scripts/init_novel.py `
  --slug silent-harbor `
  --title "静默港" `
  --review-level 8 `
  --planned-volumes 2 `
  --planned-chapters 30 `
  --mode interactive
```

然后验证工作区：

```powershell
$novelPython3 = "C:\path\to\python3.exe" # 与上文相同
& $novelPython3 .agents/skills/multi-agent-novel/scripts/validate_novel.py novels/silent-harbor --expect-phase outline_agent_approved
```

所有草稿、审核报告、来源和状态都保存在小说工作区，可以在下一次对话从 `state/run-state.yaml` 的 `next_action` 继续。已批准章节不会被自动覆盖。

## 运行要求

- 支持项目级 skills 和 custom agents 的当前 Codex 客户端；项目不依赖额外插件。
- 辅助脚本使用 Python 3，建议使用 3.12 和项目的 PyYAML 依赖。运行前用 `--version` 确认解释器。CLI 插件本身只用标准库，外部供应商需各自准备客户端。
- 联网成长需要当前任务拥有网页访问权限；无网络时自动降级，不阻塞普通创作。

如果新增的 skill 未立即出现在选择器中，重启 Codex 后重新打开本项目。

## HTML 逻辑动画多 Agent 系统

本项目还提供独立的 html-logic-animation skill：它会先启动 HTML 动画总控，再按问题类型调用数学、空间几何、线性代数或算法分析 Agent，生成可审计推导说明；随后由多个 2D/3D 执行 Agent 绘制、多个只读验证 Agent 检查，最后整合为一个物理单文件 HTML。

快速使用：

    使用 $html-logic-animation，把 Dijkstra 算法的松弛过程生成 2D HTML 动画。
    基础模型是 <Base>，模型阶梯是 <Base, Higher, Top>。

也可以同时生成两种视图：

    使用 $html-logic-animation，把空间平面相交过程同时生成 2D 和 3D。
    HTML 生成库使用 E:\LocalProgram\VibeLearn\sth\tutorialAnimGen。

关键行为：

- 有效模型等级严格为 0、1、2；逻辑分析的原始请求 3 会饱和为 2，并记录 SATURATED_TO_TOP。
- 首个 Agent 是 html_animation_director；所有叶子角色相对于用户原始基础模型解析，不累计升级。
- “逻辑推理链”是有来源、步骤、不变量和验证预言的可审计推导，不是隐藏思维过程。
- 2D 和 3D 使用两个独立 Lesson；每个文件只有一个写入者。
- 验证者只写报告，场景通过后才合并，合并后的 HTML 还要再次验证。
- 最终 dist/index.html 内联 CSS、JavaScript 和所需资源，不依赖 CDN、dist/assets 或本机库路径。
- 逻辑、Lesson 和集成阶段都有有限重试；无进展时保留检查点并停止。

完整架构、模型表、目录结构和验证说明见 [HTML 逻辑动画文档](docs/html-logic-animation.md)。

## 独立交接与省 Token

- 代码分析：code-analysis-handoff/v2；默认 indexed，逐符号 JSONL 查询和短报告；full 仍可显式启用。
- 小说：novel-handoff/v3；工具从权威 packet 提取角色 view，组件哈希避免无关 layer 重跑，正文审核仍绑定精确字节。
- 动画：html-animation-handoff/v2；单一 traceability 映射、证据化短 PASS 回执和独立最终 G6。
- 新任务默认不继承父会话全文；返回通知软上限 200 token，正文和详细报告仅保存一次。
- 只读查询先在本地按 ID/字段筛选，支持批量和分页。compose 命令直接组装已存在且哈希正确的工件，不回显全文。
- 叶子直接读取各自的 handoff.md。总控按阶段读取派发、组装与跨域规则。同一批查询按引用复用哈希校验和解析，逐选择器核对授权，翻页或新请求重新校验。
- 六向互调使用目标自己的 intake，无公共 Envelope/运行时解析器。来源引用须匹配已登记 intake；
  调用结果由目标原生校验器检查，绑定 call_id/input_signature；接收方有自己的工作区。
- 跨 Skill 深度按调用边计算，最多 3；重复祖先请求拒绝。完成门禁不能忽略未完成 required 调用。
- 旧版本工作区不兼容，保持原文件；重新初始化新运行。历史 v1→v2 迁移脚本不是 v3 入口。

完整领域契约与命令：
[代码交接](.agents/skills/multi-agent-code-analysis/references/exchange.md)、
[小说交接](.agents/skills/multi-agent-novel/references/exchange.md)、
[动画交接](.agents/skills/html-logic-animation/references/exchange.md)。

模型生成写文件的内容、工具参数和回显仍会消耗 token；把 Markdown 换成 JSON 并不保证节省。
本地筛选和组装降低回显量；真实总 token 还包括创作、推理与审核，需用同模型同任务的 usage 对比。
30% 是协作开销试验目标，目前没有声称达成真实端到端 token 降幅。

## 验证开发改动

使用 Python 3.12 或兼容 Python 3，安装 requirements-dev.txt（建议隔离虚拟环境）：

```text
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
python -m unittest discover -s .agents/skills/multi-agent-novel/tests -v
python tests/measure_prompts.py
python tests/measure_batch.py
```

插件回归使用隔离临时目录和模拟进程，不需要真实供应商账号。`measure_prompts.py` 对比 Git 基线 `27877d7` 与当前 26 个叶子角色各启动一次的 TOML 和常规交接文档字节数，可用 `--baseline` 指定已有版本。`measure_batch.py` 比较 2,000 行本地 JSONL 上 12 个选择器的旧算法与合批算法，核对响应一致后报告五轮中位耗时。两项均不衡量端到端模型用量。

tests/test_exchange.py 使用临时工作区验证真实初始化器、六向 intake/result、只读授权、哈希、
版本拒绝、分页、局部失效、代码覆盖与动画门禁。动画测试是契约测试，不冒充真实浏览器视觉验收。
现有小说回归继续检查原始硬闸门、批准事件、正文哈希和完成伪造。
