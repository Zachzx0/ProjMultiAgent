# 按需叙事控制模块

这些模块把长篇小说中容易跨章丢失的关系变成可追踪契约。只有 outline 或 chapter packet 的 `active_modules` 显式启用时才生效；未启用的模块不得增加写手负担。模块服务于用户目标和体裁承诺，不是固定配方。

## 通用规则

- 每个记录使用稳定 ID，保存来源章节/场景、当前状态、计划变化、实际变化和责任人。
- 大纲写手提出计划；各专职写手只回报本层证据；`chapter_integrator` 汇总候选变化；`continuity_editor` 验证生命周期；批准后由 `novel_director` 原子提交。
- 修改上游事实后，将依赖该事实的 packet、layer、manifest、continuity report 和 review report 标为 `stale`。
- 模块发现属于现有审核维度，不改变旧项目的八维权重。只有用户明确配置 review profile 时才可重设权重。

## `hook_payoff`

用于连载、冒险、悬疑或任何承诺跨章兑现的结构。记录：

```yaml
hook_id: HK-001
opened_at: V01-S01-C001
type: revelation       # action | revelation | emotional | decision | systemic
open_question: "读者此刻具体等待什么答案或后果"
promised_payoff: "应改变信息、风险、关系或选择的结果"
payoff_window: [V01-S01-C002, V01-S01-C004]
escalation_if_delayed: "延迟时必须提供的新证据或代价"
status: open           # open | partially_paid | paid | intentionally_open | overdue
paid_at: null
```

连续性检查：不得遗忘截止窗口；延期要有可见升级；近几章同类钩子反复只作为疲劳预警，不设跨体裁固定配额。

## `belief_matrix`

用于阴谋、误导、不可靠叙述或多阵营信息战。一个命题同时记录：

```yaml
belief_id: BL-001
proposition: "可被证明或推翻的命题"
actual_truth: "当前正史真相；若未定则写 unknown"
reader_belief: "正文已引导读者相信什么"
pov_belief: "当前 POV 相信什么"
faction_beliefs: {faction-a: "内容"}
deception_owner: char-x
evidence_seen: []
reveal_window: [V01-S02-C008, V01-S02-C010]
status: active
```

连续性检查：角色不得无来源获知；读者信息变化必须有文本证据；事实未定时不能把某一假设写成正史。

## `epoch_transition`

用于显著时间跳跃、代际更替或制度/技术跃迁。跳跃前生成 epoch card，跳跃后提交 delta：

- 时间跨度、仍存活/离场人物及原因；
- 制度、技术、资源、地理、文化语域和世界规则变化；
- 关系、债务、秘密、未兑现承诺、谜团与物件的继承者；
- 跨时代主题或意象锚点；
- 新时代角色可通过何种渠道知道旧时代事件。

连续性审计必须比较前后 epoch，而不只比较相邻章节最后一幕。

## `tactical_action`

用于战斗、追逐、潜入、救援或资源敏感动作。每个动作节拍记录：

```yaml
beat_id: B07
actor: char-a
position_before: loc-grid-a3
objective: "夺取出口控制权"
resource_before: {ammo: 4, stamina: medium}
range_and_line_of_sight: "12m；被立柱部分遮挡"
command_owner: char-b
action: "内容"
position_after: loc-grid-b2
resource_after: {ammo: 2, stamina: low}
injury_delta: "左臂擦伤"
object_control_delta: "key-card: enemy -> char-a"
```

审核在 `logic` 与 `continuity` 下检查动作可执行性、位置/资源守恒、伤势影响和指挥权。

## `mystery_lifecycle`

用于线索竞争、档案缺口、怪谈和调查。记录：

```yaml
clue_id: CL-001
introduced_at: V01-S01-C002
surface_reading: "第一眼解释"
alternative_hypotheses: []
source_reliability: medium
seen_by_characters: []
reader_seen: true
planned_test: "验证动作"
red_herring: false
status: open       # open | tested | reclassified | resolved | invalidated
resolution: null
```

返修不得把早期线索改成只为结局服务的无证据 retcon；若改判，记录新证据和受影响的信念矩阵。

## `consequence_echo`

用于创伤、债务、损失和道德代价的长期余震：

```yaml
echo_id: CE-001
subject: char-a
source_event: E-014
wound_or_debt: "内容"
coping_pattern: "内容"
triggers: []
behavioral_change: "可观察变化"
recovery_condition: "何时才可缓解"
status: active
```

人物写手和连续性编辑检查代价是否在后续选择、身体、关系或语言中留下痕迹，避免章末情绪自动归零。

## `narrative_contract`

每个场景声明叙述契约：

- `person`、`tense`、`distance`；
- `reliability`：可靠、不可靠、未知或受限；
- `knowledge_source`：观察、记忆、转述、档案、推测；
- `allowed_inference` 与禁止越权读取的内容；
- 任何人称、时间、叙述者或称呼对象切换的显式标记。

集成者统一正文，连续性编辑检查无标记切换、知识越权和把推测写成事实。

## `lore_admission`

世界资料分为：

- `deep_lore`：作者侧背景，默认不进入正文；
- `scene_available`：当前 POV 可接触；
- `reader_relevant`：此刻理解选择与代价所必需。

进入正文的资料必须有 `dramatic_use`，例如改变选择、风险、关系、谜团或情绪。只有“设定很丰富”不是准入理由。

## Scene change vector

每个场景至少改变以下一项，并在 packet 中声明进入/退出值：

- goal、risk、knowledge、belief、relationship、emotion、resource、position、promise。

若没有任何变化，大纲写手应合并、压缩或说明该场景承担的形式性功能。审核不要求机械地平均变化类型。
