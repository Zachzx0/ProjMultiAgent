# HTML 逻辑动画多 Agent 系统

html-logic-animation 把数学、空间几何、线性代数、算法或带来源证据的代码逻辑，转换成可审计推导、独立 2D/3D Lesson、验证报告和最终物理单文件 HTML。

它适合“解释逻辑为什么这样发生”的动画，不用于只有装饰性动效的普通网页。

## 快速使用

在 Codex 中打开本项目后可以直接说：

    使用 $html-logic-animation，把快速排序的分区过程画成 2D HTML 动画。
    基础模型是 <你的基础模型>，模型阶梯按 <Base, Higher, Top>。

或：

    使用 $html-logic-animation，分析这个目录中的空间几何逻辑并同时生成 2D 和 3D：
    D:\path\to\source

用户没有指定模式时默认生成 2D。指定“2D 和 3D”时会生成两个语义对应、运行时独立的 Lesson，再由总控整合进一个 HTML。

默认 HTML 生成库：

    E:\LocalProgram\VibeLearn\sth\tutorialAnimGen

该目录作为只读依赖。生成物默认写到：

    animations/<slug>/

每个全新运行会先用 Python 3 执行 .agents/skills/html-logic-animation/scripts/init_animation.py。初始化器非覆盖创建工作区并把 starter 复制到 app/；恢复已有运行时直接读取 run-manifest.yaml，不再次初始化。

## 信息组织顺序

最终页面和配套说明按以下顺序组织：

1. 一句话描述：说明这个动画项目解决什么问题、面向谁以及最终展示什么结论。
2. 文件夹结构及说明：列出审计文件、逻辑链、Lesson、Vite host、验证证据和最终 HTML 的位置与责任人。
3. 类图：展示总控、类型化分析、2D/3D 执行、验证角色与主要运行时对象之间的关系。
4. 逻辑推理链：取“用户主动选择的 LC-ID”和“总控判断重要的 LC-ID”的并集，按依赖顺序展示。每条链在相应步骤内嵌图示或已验证动画，而不是只给出外部链接。

## 编排结构

~~~mermaid
flowchart TD
    U[用户 prompt / 本地逻辑 / 权威来源] --> M[解析动态模型阶梯]
    M --> D[先启动 html_animation_director]
    D --> R{领域路由}
    R --> A1[数学分析]
    R --> A2[空间几何分析]
    R --> A3[线性代数分析]
    R --> A4[算法分析]
    A1 --> L[冻结可审计 LC 逻辑链]
    A2 --> L
    A3 --> L
    A4 --> L
    L --> P[场景计划]
    P --> E2[多个 2D 执行 Agent]
    P --> E3[多个 3D 执行 Agent]
    E2 --> V1[逻辑验证报告]
    E3 --> V1
    E2 --> V2[视觉与运行时验证报告]
    E3 --> V2
    V1 --> G{全部关键门禁通过?}
    V2 --> G
    G -->|否，有限轮次| F[定向返修]
    F --> V1
    G -->|是| I[总控整合物理单 HTML]
    I --> FV[最终集成复验]
    FV --> O[dist/index.html]
~~~

主线程只解析模型和必要输入，首个启动的 Agent 必须是 html_animation_director。所有类型化分析、绘制和验证任务都由总控派发；叶子 Agent 不继续创建子 Agent。

## 类图

~~~mermaid
classDiagram
    direction LR

    class PrimaryRelay {
        +initializeWorkspace()
        +resolveModelLadder()
        +startDirector()
    }
    class HTMLAnimationDirector {
        +routeDomains()
        +freezeLogicChains()
        +assignScenes()
        +enforceGates()
        +integrateSingleHTML()
    }
    class LogicAnalyst {
        <<interface>>
        +writeAuditableChain()
    }
    class MathAnalyst
    class SpatialGeometryAnalyst
    class LinearAlgebraAnalyst
    class AlgorithmAnalyst
    class AnimationExecutor {
        <<interface>>
        +implementLesson()
    }
    class Canvas2DExecutor
    class ThreeExecutor
    class LogicValidator {
        +writeLogicReport()
    }
    class VisualValidator {
        +writeVisualReport()
    }
    class ViteAppHost {
        +Lesson[]
        +build()
        +inlineAssets()
    }

    PrimaryRelay --> HTMLAnimationDirector : first Agent
    HTMLAnimationDirector --> LogicAnalyst : routes bounded analysis
    LogicAnalyst <|.. MathAnalyst
    LogicAnalyst <|.. SpatialGeometryAnalyst
    LogicAnalyst <|.. LinearAlgebraAnalyst
    LogicAnalyst <|.. AlgorithmAnalyst
    HTMLAnimationDirector --> AnimationExecutor : assigns frozen scenes
    AnimationExecutor <|.. Canvas2DExecutor
    AnimationExecutor <|.. ThreeExecutor
    HTMLAnimationDirector --> LogicValidator : requests independent gate
    HTMLAnimationDirector --> VisualValidator : requests independent gate
    Canvas2DExecutor --> ViteAppHost : Canvas2D Lesson
    ThreeExecutor --> ViteAppHost : Three Lesson
    LogicValidator ..> ViteAppHost : read-only review
    VisualValidator ..> ViteAppHost : read-only review
    HTMLAnimationDirector --> ViteAppHost : owns final integration
~~~

## 模型等级

有效等级严格是 [0,3) 中的三个值：

| 有效等级 | 含义 |
| ---: | --- |
| 0 | 用户选择的基础模型 |
| 1 | 提高一档 |
| 2 | 本次允许的顶端档 |

用户原始角色清单把逻辑分析标成 3 级。系统保留 requested_level: 3 作为审计信息，但运行时解析为 effective_level: 2，并记录 SATURATED_TO_TOP。

| 角色 | requested | effective |
| --- | ---: | ---: |
| 总控 | 1 | 1 |
| 数学/空间几何/线性代数/算法分析 | 3 | 2 |
| 2D/3D 绘制执行 | 1 | 1 |
| 逻辑/视觉/集成验证 | 2 | 2 |

模型名称不写死在 Agent 配置中。每次运行从用户原始基础模型建立动态 ladder；所有角色都相对于这个原始基础模型计算，不能一层一层累计升级。无法可靠判断模型高低时会请求用户提供有序阶梯，而不是根据名称猜测。

## 可审计逻辑链

这里的“逻辑推理链”不是模型隐藏思维过程。每个 LC 文件记录可复核的：

- 输入、定义和假设；
- 稳定 Step ID 与依赖关系；
- 公式、规则、状态变化或源码证据；
- 可审计结果；
- 不变量、边界条件和反例；
- 2D/3D 动画表达；
- 关键帧验证预言；
- 来源、置信度和未决项。

逻辑链冻结后才允许绘制。若后续修改逻辑链版本，所有依赖的场景、Lesson 和旧验证报告都会失效，避免让过期画面继续通过。

## 2D 与 3D

tutorialAnimGen 的一个 Lesson 只能选择 canvas2d 或 three：

- 2D 图元包括点、线、折线、多边形、圆、矩形、文字、网格和箭头；
- 3D 图元包括盒、球、线、平面、网格和箭头；
- 两种模式同时生成时，各自拥有独立 runtime；
- 全局控制器只同步语义 frame，不共享 VisualNode。
- 播放速度提供 0.25×、0.5×、1×、1.5×、2×、3× 和 4×。

3D 只有在深度、遮挡、相机、立体拓扑或三维运动承载真实信息时才有必要。用户明确要求 3D 时会生成；用户未指定时默认采用更轻量的 2D。

## 生成物

典型运行目录：

    animations/<slug>/
    ├── request.md
    ├── run-manifest.yaml
    ├── decisions.md
    ├── sources/manifest.md
    ├── logic/chains/<LC-ID>.md
    ├── storyboard/scene-plan.md
    ├── lessons/<LC-ID>/2d/
    ├── lessons/<LC-ID>/3d/
    ├── app/                       # starter 复制出的 Vite host
    ├── validation/
    ├── dist/index.html
    ├── run-report.md
    ├── workspace.json             # 可选机器索引，project = app
    └── library-snapshot.json      # 可选只读依赖快照

分析 Agent 分别拥有不同 LC 文件，绘制 Agent 分别拥有不同 Lesson，验证 Agent 只写报告。最终 app、dist/index.html 和运行总结由总控统一拥有，避免多个 Agent 抢写一个 HTML。

## 为什么还要做单文件内联

app/ 的 Vite 配置把生产输出写到工作区根 dist/，初始构建会生成 dist/index.html 和 dist/assets 下的 JS/CSS。这样的 index.html 只是单入口，不是物理单文件。

最终整合会把本地 JavaScript、CSS 和所需资源内联，并验证：

- 分发目录只剩 index.html；
- 没有 script src、外部 stylesheet、modulepreload 或 CDN；
- 没有默认库和用户源目录的绝对路径；
- 断网后仍能完整运行；
- 2D/3D 舞台、控件、seek、回退和 reset 可复现；
- 页面没有阻断性控制台错误。

依赖无法内联时任务会报告 BLOCKED，不会把普通 Vite 入口页冒充物理单 HTML。

## 验证和停止

验证分为：

1. 逻辑链冻结；
2. Lesson 静态契约；
3. 逻辑步骤与关键帧覆盖；
4. 浏览器、视觉、控件和可访问性；
5. 2D/3D 语义一致性；
6. 最终集成和物理单文件复验。

验证 Agent 不修改绘制产物，只提供带 criterion、expected、actual、evidence、reproduction 和 failure_signature 的报告。关键维度互补，因此不使用多数票覆盖失败。

默认上限是逻辑链修订 2 轮、单 Lesson 返修 3 轮、最终集成返修 3 轮。同一失败连续出现两次或连续两轮没有进展时提前停止，保留最后通过的检查点和明确恢复动作。
