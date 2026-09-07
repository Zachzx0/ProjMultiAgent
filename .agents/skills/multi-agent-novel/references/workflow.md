# 多 Agent 长篇小说协作流程

本文件规定总控如何推进一个可暂停、可返修、可恢复的长篇小说项目。文件格式与目录见 [workspace-schema.md](workspace-schema.md)，意图识别与 Agent 选择见 [routing.md](routing.md)。

## 核心不变量

1. 用户的明确要求、禁区与已批准大纲优先于写手偏好。
2. 必须先完成大纲并通过大纲门禁，才可进入正式分章写作；用户明确要求的试写不视为正式章节。
3. 大纲至少同时包含：Markdown 分层大纲、Mermaid 时序图、流程图、`mindmap` 脑图、人物关系与事件推进信息。
4. 以“卷 → 阶段/幕 → 章节 → 场景/节拍”组织长篇内容；短篇可省略卷，但仍保留阶段与章节 ID。
5. 每章只从一个已冻结版本的 `chapter packet` 开工。环境、人物/动作、对白等写手可并行，但不能各自补写互相冲突的事实。
6. 并行稿先由 `chapter_integrator` 融合，再由 `continuity_editor` 独立审计，最后进入 `review_editor` 章节审核。三步各自持久化产物；任一步未通过都不得发布为批准章节，也不得默认推进下一章。
7. 所有派发任务都有稳定幂等键；恢复运行时优先复用已验证产物，不重复写作或覆盖用户修改。
8. 所有审核结论绑定目标 artifact 的精确字节哈希。packet 按组件判断受影响 layer；任一 layer 或集成稿变化后，其下游报告失效。
9. `novel_director` 是 requirements/project 状态盖章、run-state、events、checkpoints、批准章节和 canon 提交的唯一写者；其他 Agent 只写独占候选或报告。
10. 每个节拍只有一个 prose owner。其他专职 Agent 根据 packet 的 `lane_mode` 提供约束、检查或片段，`chapter_integrator` 对候选章节拥有唯一完整写权。

## 状态机

```mermaid
flowchart TD
    A[INTAKE 接收需求] --> B[CLARIFY 澄清与记录假设]
    B --> C[OUTLINE_DRAFT 大纲写作]
    C --> D[OUTLINE_REVIEW 大纲审核]
    D -->|需返修| C
    D -->|Agent 审核通过| E[OUTLINE_AGENT_APPROVED 冻结候选]
    E -->|交互模式：用户批准| E2[OUTLINE_APPROVED]
    E -->|自动模式：无需用户批准| E2
    E2 --> F[PACKET_READY 生成本章任务包]
    F --> G1[环境写手]
    F --> G2[人物/动作写手]
    F --> G3[对白写手]
    F --> G4[其他按需写手]
    G1 --> H[CHAPTER_INTEGRATION 章节整合]
    G2 --> H
    G3 --> H
    G4 --> H
    H --> H2[CONTINUITY_REVIEW 连续性审计]
    H2 -->|需修复| J[REVISION]
    H2 -->|通过| I[CHAPTER_REVIEW 章节审核]
    I -->|定向返修| J[REVISION]
    J --> H
    I -->|通过| K[CHAPTER_APPROVED 更新正史台账]
    K -->|还有章节| F
    K -->|全书完成| L[FINAL_REVIEW / COMPLETE]
```

允许的持久状态为：`intake`、`clarifying`、`outline_drafting`、`outline_review`、`outline_revision`、`outline_agent_approved`、`outline_approved`、`packet_ready`、`chapter_drafting`、`chapter_integration`、`continuity_review`、`chapter_review`、`chapter_revision`、`chapter_approved`、`final_review`、`complete`、`paused`、`blocked`。`outline_agent_approved` 表示审核 Agent 已通过但交互模式仍等待用户批准；短暂执行动作不要伪装成已提交状态。

## 1. 接收与需求澄清

总控先把用户原文完整保存在需求文件，再区分：

- **硬约束**：题材、受众、篇幅、视角、时代、结局方向、不可出现内容、必须出现内容、合法合规要求。
- **偏好**：风格、节奏、对白密度、描写浓度、参考气质。
- **未知项**：会改变核心冲突、主要人物或卷章结构，且无法安全推断的选择。
- **可逆假设**：不会显著改变故事方向，可先采用并清楚标注的默认值。

优先一次性提出少量高价值问题，避免把写作变成问卷。通常先确认：核心命题/一句话故事、类型与受众、主角及目标、世界与时代、预期规模、叙事视角与语气、内容边界、审核严苛度 `0–10`。若答案缺失但不阻塞，记录假设并继续；若两个合理答案会产生完全不同的大纲，暂停在 `clarifying` 等待用户选择。

大纲讨论期间，每次向用户展示“当前共识、待决定分歧、选择的后果”。用户的回答写入决策记录，不能只留在对话上下文里。

## 2. 大纲阶段与门禁

### 规划尺度

项目在 `project.yaml` 选择 `full_book` 或 `rolling_wave`：

- `full_book` 适合篇幅可控、远端章节因果可较早冻结的作品；
- `rolling_wave` 仍需冻结结局方向、卷/阶段转折、主要人物弧和必兑现承诺，但只把 `detailed_horizon_chapters` 内的章节细化到可派发程度。每章批准后滚动扩展窗口并重新审核受影响的未来卡。

任何模式都不能把未细化的远端章节伪装成 packet-ready。大纲按需激活 [narrative-ledgers.md](narrative-ledgers.md) 的模块，并把稳定 hook、belief、mystery、epoch 和 consequence 记录写入 `outline/story-ledger.md`。

### 必交内容

大纲写手使用 `assets/novel-template/outline.md`，产出：

- 一句话梗概、主题、读者承诺、主要冲突与结局方向；
- 卷、阶段/幕、章节、场景/节拍的 Markdown 层级；
- 每章的 POV、时间地点、参与人物、目标、阻力、转折、结果、伏笔与回收；
- 人物表与关系表，至少标明欲望、外显目标、隐藏目标、关系变化；
- 事件推进表，标明因果、依赖、影响章节和不可逆后果；
- Mermaid `sequenceDiagram`：关键角色、组织或信息在时间中的互动；
- Mermaid `flowchart`：主要事件的因果、分支、失败路径与汇合；
- Mermaid `mindmap`：世界、阵营、人物、主题、地点或线索的层级；
- 连续性种子：时间锚点、世界规则、物件状态、伤病、秘密、伏笔与禁改事实。

Mermaid 图必须与文字大纲表达同一版事实。图过大时可按卷拆分，但总览图仍需保留。

### 大纲审核门

审核 Agent 检查：需求覆盖、因果闭合、人物动机、世界规则、时间可行性、高潮递进、伏笔回收、内容边界，以及图文一致性。审核决策只能是 `pass | revise | reject | escalate`；`blocked` 是总控持久状态，不是审核决策。映射如下：

- `pass`：冻结 `outline_version` 并记录摘要哈希。交互模式先进入 `outline_agent_approved`，待用户批准后才进入 `outline_approved`；自动模式将 `user_approval_status` 记为 `not_required` 后直接进入 `outline_approved`；
- `revise`：列出带负责人、证据和验收条件的返修项，回到大纲写手；
- `reject`：只有放弃被禁止的核心才可能接受，总控记录原因并进入 `blocked`；任何安全且有限的修复必须由审核员输出 `revise`；
- `escalate`：缺少关键证据、授权或用户决定；总控保持现场、进入 `blocked` 并提出唯一必要问题。

当 `review_level: 0` 时，跳过可选文学质量评分，但审核 Agent 仍全量执行法律、安全、版权和用户硬约束四项硬闸门并输出 `pass_through` 记录；硬闸门通过后大纲自动放行。当等级大于 `0` 时，按项目阈值与审核指南执行。未经 `pass` 不派发正式章节写作。

## 3. 章节规划与 Chapter Packet

总控和大纲写手从已批准大纲生成一章一个任务包。任务包版本冻结后，所有本章写手读取同一冻结 manifest 所选的组件视图。至少包含：

- **章节契约**：卷/阶段/章 ID、标题、字数范围、POV、时态、语气、开场状态、结尾状态、必须达成与禁止偏离项。
- **前情**：上一章刚发生什么；进入本章时每个相关角色知道什么、不知道什么；未解决冲突与在途事件。
- **场景清单**：时间、地点、光线、天气、声音、气味、温度、空间边界、可通行路径和镜头/视点可见范围。
- **环境库存**：能看到的自然/人造环境；必须出现与可选的动物、植物、人物之外的活物、死物/器具；每项的状态、位置、用途与是否可交互。禁止环境写手凭空加入会改变剧情的关键物件。
- **角色任务**：角色当下动作、目的、阻力、策略、情绪外显、身体状态、刚刚做过的事、进入/离开位置、秘密与信息边界。
- **对白任务**：每段对话的说话人、表面目的、潜台词、关系张力、必须传达/不得泄露的信息、声音特征及预期转折。
- **节拍与交接**：按顺序列出触发、行动、反应、发现、选择、结果；标明负责写手和跨稿依赖。
- **连续性与审核**：正史引用、伏笔、时间预算、敏感边界、审核等级与本章验收标准。
- **叙事控制**：active modules、scene change vector、hook/payoff、读者与 POV 信念边界、叙述可靠性、跨时代/战术/谜团字段（仅在模块激活时）。
- **写作所有权**：每个节拍一个 prose owner；每个角色的 `lane_mode`；packet byte hash、依赖 hash、contract hash 和独占 allowed writes。

大纲写手在派发前负责“导演说明”：告诉环境写手此刻可见什么、有哪些动植物和死物、相关人物正在做什么；告诉人物/对白写手角色身处何处、正在做什么、目的是什么、刚刚做过什么。存在歧义时先更新任务包，不让多个写手分别猜测。

## 4. 并行写作与集成

可并行派发的典型任务。packet 只选择实际需要的角色，不得把下表当固定三件套：

| 工种 | 独占重点 | 必须回报的结构化信息 |
| --- | --- | --- |
| 环境写手 | 场景白描、感官、空间、氛围、旁白承接 | 使用/新增物件，位置变化，时间消耗，环境变化 |
| 人物/动作写手 | 背景显影、行动、表情、肢体、心理与人物弧 | 动机兑现，身体/情绪变化，知情状态，关系变化 |
| 对白写手 | 对话、潜台词、语气、打断与沉默 | 新披露信息，承诺/谎言，关系变化，口癖使用 |
| 专项写手 | 战斗、推理、历史、科技等按需片段 | 依赖事实、风险、需核验处、对正史的影响 |

并行写手只写分配的节拍，不独立决定核心结局。每份输出使用 `writer-output.md`，声明 `lane_mode: constraints | fragments | prose` 和实际消费的 `component_hashes`。同一节拍只能有一个 `prose` owner；其他输出不得与其争夺完整正文。并行写手只写 task-local research proposal，不写共享 source ledger。

章节整合由 `chapter_integrator` 完成，并写入 `work/<chapter-id>/integrated.rNN.md` 与同目录的 `integration-manifest.rNN.md`：

1. 按节拍而不是按写手整块拼接，统一 POV、时态、语体、叙述距离与可靠性。集成者可在批准节拍内重写连接和冲突文本，但不得改变事件结果或越过信息边界。
2. 对照任务包与连续性台账解决冲突；批准大纲和已有正史优先，不能静默折中。
3. 检查时间、位置、物件、伤病、知识边界、称谓、口癖、关系和伏笔状态。
4. 对未授权的新事实选择删除、标注为提案，或送回大纲写手；不要直接写入正史。
5. 生成集成稿和候选台账变更，尚未审核前不提交为正史。
6. 验证所有实际选中 layers 引用当前相关 component hashes；未选角色不要求产物。

随后由 `continuity_editor` 独立读取集成稿、manifest、批准大纲和正史，写入 `continuity/<chapter-id>.rNN.md`。它核对时间、空间、人物知识、物件、因果、世界规则与伏笔，提出 ledger deltas，但不得改正文或自行批准。状态依次记录为 `chapter_integration`、`continuity_review`；只有连续性状态为 `pass` 才可进入 `chapter_review`。

### Artifact DAG 与失效传播

```text
frozen packet
  -> selected specialist layers
  -> integrated draft + manifest
  -> continuity report bound to integrated_hash
  -> review report bound to target_hash
  -> atomic chapter/canon/state/event commit
```

packet 使用规范化组件 hash；其他节点使用字节 hash。任何被消费依赖变化，其后代进入 `stale`。返修从最早变化节点重跑；不得修改正文后复用旧 continuity/review PASS。哈希统一是文件实际字节的 SHA-256，登记在 state/tasks；不要在文件内部保存自引用 `content_hash`。

## 5. 每章审核与返修

章节审核读取：需求、批准大纲、任务包、集成稿、integration manifest、连续性报告、当前连续性台账和上一批准章节。审核报告使用 `review-report.md`，至少覆盖合理性、连续性、角色一致性、环境可视性、对白目的、节奏、语言、用户边界与合法合规风险。审核决策仍只使用 `pass | revise | reject | escalate`。

- `pass`：提交章节，应用候选连续性变更，保存章末状态快照，然后进入下一章。
- `revise`：将问题拆成最小责任域，返给对应写手；跨域冲突返给集成 Agent；大纲本身有错则回退至大纲变更流程。
- `reject`：只有放弃被禁止的核心才可能接受，总控转为 `blocked`；任何安全且有限的修复必须由审核员输出 `revise`；
- `escalate`：需要用户决定、资料缺失、授权不足或约束互斥；总控转为 `blocked` 并记录 `required_input`。

返修单必须含：问题位置、违反的约束/事实、目标结果、负责人、不可破坏内容和验收方式。默认最多 `max_revision_rounds` 轮；到限仍失败时暂停并给用户选择，不以无限自动重写掩盖结构问题。`review_level: 0` 跳过可选文学质量评分和审美返修，但仍全量执行四项硬闸门并输出 `pass_through` 记录；硬闸门通过后立即接受集成稿。

章节提交是一个单写者事务：先验证 draft/manifest/continuity/review 的 hash 链，再写批准章节候选、应用 ledger deltas、写 checkpoint 和 event，最后原子替换 run-state。中断时以最后完整 checkpoint 为准。其他 Agent 不得同时写 canon 或 run-state。

## 6. 用户改稿与大纲变更

用户手改文本始终视为高优先级输入，不得在恢复或返修时覆盖。收到会改变已批准大纲的请求时：

1. 建立 `change_request_id`，列出受影响的卷、章、人物事实和伏笔。
2. 生成影响分析，让用户确认重大不可逆改动；小型局部改动可在记录假设后执行。
3. 递增 `outline_version`，只使依赖旧事实的未批准任务/章节失效。
4. 已批准章节默认保留并用补丁修订；除非用户明确要求，不批量重写历史章节。

## 7. 状态恢复与幂等

### 稳定标识

- `run_id`：一次项目运行；恢复时不新建。
- `outline_version` 与 `packet_version`：单调递增。
- `chapter_id`：稳定格式，如 `V01-S02-C007`。
- `task_key`：`{run_id}:{chapter_id}:{role}:{packet_version}:{revision_round}`。
- `input_hash`：任务包、相关正史和约束的规范化摘要。

同一 `task_key + input_hash` 已有 `validated` 或 `committed` 输出时直接复用。哈希不同则创建新版本，绝不覆盖旧稿；任务显示 `running` 但没有完整产物时可重试同一幂等键。

每个 task 还必须记录 `contract_hash`、`component_hashes`（专项写手）及 `packet_hash`（集成/审查）、`input_artifacts`、`allowed_writes`、`execution_mode`、`target_hash` 和 `stale_reason`。只有这些依赖全部匹配才能复用。

### 提交顺序

1. 先写带版本号的候选产物并校验可读性。
2. 在状态清单登记路径、摘要哈希、生产者、输入版本与状态。
3. 审核通过后再把候选标记为 `committed`，更新连续性台账与章末快照。
4. 最后更新 `next_action`。中途崩溃时，以最近一个完整提交为准。

恢复时依次检查：项目配置 → 运行状态 → 已批准大纲及哈希 → 当前任务包 → 专项写手产物 → 集成稿与 integration manifest → continuity report → review report → 连续性台账。每个路径和哈希都登记在 `tasks`；发现状态声称完成但文件缺失/哈希不符时，将该步降为 `needs_repair`，只重做受影响步骤。不要因恢复而重新联网学习、重新提问、重复写作或重复写入台账。

### 安全暂停点

在以下位置保存快照：需求共识、大纲每次审核、大纲批准、任务包冻结、并行稿齐备、章节整合完成、连续性审计完成、每次审核、章节批准。`paused` 与 `blocked` 必须保留 `reason`、`next_action`、`required_input` 和最近提交 ID，确保下一次可从原处继续。

## 完成条件

全书完成需满足：所有计划章节 ID 唯一且为 `chapter_approved`；每章最新 PASS 绑定批准正文 hash；连续性台账无未解决致命冲突；必回收 hook/payoff/谜团已兑现或获用户同意保留开放；final manifest 列出所有章节与 ledger hash；最终审核 PASS 绑定该 manifest；最后 checkpoint 与 event 完整；项目状态写为 `complete`，并列出未决提案和可追溯版本。

## v3 执行入口

组件规范和命令见 workspace-schema.md 最后“v3 组件依赖与轻量交接”节，消息和跨 Skill 调用见 exchange.md。
writer-output.md 的正文只给整合者读取；总控默认读 receipt。canonical delta 只保留在集成 manifest 中，其他报告引用 ID。
