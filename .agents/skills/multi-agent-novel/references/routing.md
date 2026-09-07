# Prompt 意图路由与 Agent 派发

总控先判断用户想得到什么，再把关键词作为证据，不能仅凭命中一个词机械派发。路由结果应写入项目状态，便于恢复时沿用同一意图。

## 路由优先级

1. 用户明确指定的动作、Agent、文件或阶段。
2. 当前项目状态与门禁：例如大纲未批准时，“写第三章”先触发缺失的大纲流程或明确标为试写。
3. 用户的核心交付物：新建长篇、改大纲、写章节、审核、返修、续写、恢复。
4. 关键词、篇幅、上下文与所指对象。
5. 无法确定且不同选择会显著改变结果时，提出一个合并澄清问题。

“讨论/建议/分析”默认只给建议，不创建或改写项目；“生成/写/续写/改/审核/保存”才执行对应工作。分析本地小说或参考语料时源目录只读；只有用户明确说“升级技能/系统”才允许进入 `skill.evolve`。

## 关键词与意图表

| 关键词或表达（示例） | 主意图 | 首要 Agent | 协作者/后续 |
| --- | --- | --- | --- |
| 长篇小说、新书、从零写、开书、帮我写小说 | `novel.create` | 总控 → 大纲写手 | 审核门后按章派发全部工种 |
| 大纲、剧情走向、分卷、分章、章纲、故事线、时间线、脑图 | `outline.create_or_edit` | 大纲写手 | 连续性 Agent、审核 Agent |
| 世界观、设定、规则、阵营、地点、历史 | `world.build` | 大纲写手/设定写手 | 人物、环境、连续性 |
| 人物、人设、角色卡、背景、动机、性格、弧光、关系 | `character.design` | 人物写手 | 大纲写手、连续性 |
| 对白、台词、对话、潜台词、口癖、语气 | `dialogue.write_or_edit` | 对白写手 | 人物写手、连续性/集成 |
| 环境、场景、风景、氛围、白描、感官、旁白 | `environment.write_or_edit` | 环境写手 | 大纲写手、集成 |
| 第几章、写本章、正文、扩写章纲 | `chapter.write` | 总控 | 大纲导演 → 并行写手 → 章节整合 → 连续性审计 → 审核 |
| 续写、接着写、继续上次、恢复、断点 | `project.resume` | 总控 | 状态校验后恢复 `next_action` |
| 审核、review、评分、合理吗、合法吗、敏感、严苛度 | `review.run_or_configure` | 审核 Agent | 责任写手返修；必要时用户决策 |
| 前后矛盾、一致性、时间不对、吃设定、伏笔、回收 | `continuity.audit_or_fix` | 连续性 Agent | 大纲/对应写手/审核 |
| 润色、改写、重写、扩写、缩写、节奏、文风 | `prose.revise` | 总控按对象路由 | 审核；不默认改正史事实 |
| 学习、成长、联网找资料、更新 guide、素材积累 | `agent.learn` | 总控/成长流程 | 对应工种 Agent；记录来源与去重 |
| 导出、整理、合并、定稿 | `project.package` | 总控 | 连续性与最终审核 |
| 解析小说、分析手稿、通读作品 | `manuscript.analyze` | 手稿分析 Agent/总控 | 按需连续性、人物或审核 Agent |
| 分析语料库、多书共性、叙事 DNA | `corpus.analyze` | 手稿分析 Agent/研究 Agent | 输出证据矩阵；可选 DNA memory pack |
| 导入现有小说目录、迁移旧项目 | `project.inspect_or_migrate` | 总控 | 只读盘点 → 映射计划 → 显式写入 |
| 升级 skill、进化工作流、修改多 Agent 系统 | `skill.evolve` | 总控/技能维护流程 | corpus 证据 → 回归标准 → 系统补丁 |

关键词冲突时按“交付物对象”拆分。例如“审核第三章对白”是 `review.run`，审核范围为对白，不是重新创作对白；“把大纲里的第二章写成环境白描”是章节试写或环境子任务，仍需检查大纲门禁。

## 分析、DNA 与系统升级

- `manuscript.analyze` 和 `corpus.analyze` 不要求 outline gate，也不创建重复小说工作区。按 [corpus-learning.md](corpus-learning.md) 预检格式、文本层、抽样与版权用途。
- schema v1 工作区只允许分析、审核、打包和只读恢复检查；生产 Agent 的 v2 contract 不得假装兼容。先运行 `python scripts/migrate_novel_v1_to_v2.py <workspace> --inspect`，确认后用 `--apply --output <new-workspace>` 迁移到新目录。迁移器保留源目录与批准章节字节；旧生产态会暂停到 contract rehydration。
- 用户调用 `novel-dna-learner` 时，可生成默认未批准的 DNA memory pack；只有 review 通过并经用户确认后才追加到 `agent_memory_refs`。
- `skill.evolve` 必须来自用户明确授权。先固定“证据定位 → 抽象机制 → 适用范围/限制 → 目标契约 → 行为测试”；普通学习不得修改 `.agents/` 或 `.codex/`。
- 导入源目录分为 `inspect`、`map`、`apply`。前两步只读；`apply` 写入独立 `novels/<slug>/`，不改源文件。

## 复合意图的派发

### 从零创作

`novel.create` → 需求澄清 → 大纲写手 → 大纲审核 → 章节任务包 → 环境/人物/对白等并行写手 → 章节整合 → 连续性审计 → 章节审核 → 下一章。

### 只改某一部分

- 若用户给出独立文本且不要求纳入项目，直接派给对应写手，结果标为 `standalone`。
- 若文本属于现有项目，先加载批准大纲、任务包和连续性台账，修改后执行影响分析与适当审核。
- 若请求会改变角色动机、世界规则、结局或关键因果，升级为 `outline.change_request`，不能仅做表面润色。

### 同时要求多种描写

把可独立的节拍并行派发，但给所有写手同一 `chapter packet`。存在以下依赖时顺序执行：

- 大纲写手先定义动作、目的、前情和可见环境；
- 人物动作决定物件位置后，环境写手才描写其后果；
- 信息披露顺序决定后，对白写手才写潜台词；
- 所有子稿完成后才做章节整合；集成稿与 manifest 齐备后做独立连续性审计，审计通过后才做章节审核。

## 路由输出契约

每次总控决策至少形成以下记录，可写入状态文件：

```yaml
route_id: R-{{序号}}
primary_intent: novel.create
secondary_intents: []
target_scope: project
requested_agents: []
selected_agents: [outline, review]
current_gate: requirements
blocking_questions: []
assumptions: []
inputs: []
expected_outputs: [requirements.md, outline/outline.md]
next_gate: outline_review
task_key: "{{run_id}}:{{scope}}:{{role}}:{{contract_version}}:{{attempt}}"
contract_version: 2
contract_hash: "sha256:..."
input_artifacts: []
allowed_writes: []
execution_mode: custom
```

`selected_agents` 必须解释为完成交付所需的最小集合；不要因为存在某类 Agent 就无条件调用。每个派发都绑定 contract hash、输入 artifact hashes 和独占 allowed writes。fallback 还要记录请求角色、实际 Agent、能力差异，不能只写一个模糊标志。

## 需求澄清路由

只有下列缺失通常会阻塞全书大纲：

- 用户无法接受的题材/内容边界不明且受众敏感；
- 核心主角、核心目标或结局方向存在互斥解释；
- 用户指定参考作品，但想借鉴的是题材、结构还是语言不明；
- 目标是续写现有项目，但缺少需要接续的文本或状态；
- 审核等级不是 `0–10` 的可解析数值，且用户要求按该等级验收。

其余项目可采用清楚标注、易于回滚的默认值：默认第三人称限知、章节长度以项目目标均分、先提供一版可讨论大纲、未指定的风格不模仿任何在世作者。大纲写手应继续邀请用户讨论走向，但不要反复询问已经记录的答案。

## 门禁与降级规则

- 大纲未达到 `outline_approved`：正式 `chapter.write` 路由改为“补齐/审核/请求用户批准大纲”。`outline_agent_approved` 在交互模式下仍不能开写；若用户坚持先看效果，产出带 `sample_only: true` 的试写，不进入正史。
- `review_level: 0`：审核 Agent 跳过可选文学质量判断，但仍全量执行法律、安全、版权和用户硬约束四项硬闸门，输出 `pass_through` 记录后再放行。
- 审核决策路由固定为：`pass` 进入对应批准阶段；`revise` 表示存在安全且有限的修复方案，进入 `outline_revision` 或 `chapter_revision` 并只派给责任工种；`reject` 表示只有放弃被禁止的核心才可能接受，直接进入 `blocked`；`escalate` 进入 `blocked` 或 `paused`，同时写明 `required_input` 与 `next_action`。审核报告本身不得输出 `blocked`。
- 并行资源不足：按依赖顺序串行执行，产物契约不变；不得因此强制调用 packet 未选择的角色。
- 上游 artifact 变化：将所有后代标为 `stale`，从最早失效节点恢复。旧 PASS 不得绑定新正文。
- 并行学习：各 writer 只写 `research/proposals/<task-id>.yaml`；共享 sources、guide、canon、state 由指定单写者串行合并。
- 专项知识不可靠：标记核验需求，优先让专项研究或写手处理；不得把猜测悄悄写成正史。
- 用户要求暂停：写入安全暂停点和 `next_action`，不继续派发新任务。

## 示例

| 用户 prompt | 路由结果 |
| --- | --- |
| “写一部长篇中式奇幻，审核 8 级” | `novel.create`；澄清少量核心选项后启动大纲写手，审核等级设 8 |
| “给第二卷做人物关系脑图，先别写正文” | `outline.create_or_edit`；大纲写手 + 连续性，禁止章节写作 |
| “继续上次第三章” | `project.resume`；先校验状态与哈希，再执行保存的 `next_action` |
| “这段对白是否暴露秘密太早？” | `review.run`，范围为信息边界；大纲/连续性作证据，不自动改文 |
| “把雨夜码头写得更压抑，但不要改动作” | `environment.write_or_edit`；锁定动作事实，只改环境与旁白层 |
