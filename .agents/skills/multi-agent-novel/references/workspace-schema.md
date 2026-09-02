# 小说项目工作区与数据契约

本结构是 schema v2 的持久化契约；v1 项目保持只读兼容并通过显式迁移升级。现有项目只有在 validator 能读取映射时才可使用等价目录。模板位于 `assets/novel-template/`。

## 目录结构

```text
{{novel-root}}/
├─ project.yaml
├─ requirements.md
├─ outline/
│  ├─ outline.md
│  └─ story-ledger.md
├─ canon/
│  ├─ world.md
│  ├─ timeline.md
│  ├─ continuity-ledger.md
│  └─ characters/
│     └─ {{character-id}}.md
├─ guides/
│  ├─ outline/guide.md
│  ├─ character/guide.md
│  ├─ dialogue/guide.md
│  ├─ environment/guide.md
│  ├─ review/guide.md
│  └─ director/guide.md
├─ research/
│  ├─ sources.yaml
│  ├─ notes/
│  └─ proposals/
├─ learning/
│  └─ {{corpus-name}}/{{run-id}}/
├─ packets/
│  └─ V01-S01-C001.v001.md
├─ work/
│  └─ V01-S01-C001/
│     ├─ environment.r00.md
│     ├─ character.r00.md
│     ├─ dialogue.r00.md
│     ├─ integrated.r00.md
│     └─ integration-manifest.r00.md
├─ continuity/
│  └─ V01-S01-C001.r01.md
├─ reviews/
│  ├─ outline.r01.md
│  └─ V01-S01-C001.r01.md
├─ chapters/
│  └─ V01-S01-C001.md
├─ final/
│  └─ manuscript-manifest.yaml
└─ state/
   ├─ run-state.yaml
   ├─ events.jsonl
   └─ checkpoints/
      └─ {{checkpoint-id}}.yaml
```

`work/` 保存候选稿，`chapters/` 只保存批准稿。用户直接修改批准稿后，应记录新的 `user_revision` 和哈希，旧 review 自动 stale，不能用旧候选稿覆盖。`learning/` 中的 DNA memory pack 默认未批准，也不是 canon。

## 命名规则

- 卷：`V01`；阶段/幕：`S01`；章节：`C001`；完整章 ID：`V01-S01-C001`。
- 场景：在完整章 ID 后追加 `-SC01`。
- 人物和地点使用稳定、语言无关的短 ID，如 `char-lin`、`loc-old-port`；显示名可修改，ID 不修改。
- 版本：三位单调递增 `v001`；返修轮：`r00`、`r01`。
- 不在文件名中使用标题、空格或会随剧情变化的名称。

## `project.yaml`

项目配置保存用户目标和执行策略，不保存瞬时进度。关键字段：

```yaml
schema_version: 1
project_id: novel-{{slug}}
title: "{{书名}}"
language: zh-CN
premise: "{{一句话故事}}"
review_level: 6
max_revision_rounds: 2
structure:
  planned_volumes: 3
  planned_chapters: 60
writing:
  pov: third_limited
  tense: past
  target_words_per_chapter: [3000, 5000]
constraints:
  required: []
  forbidden: []
```

`review_level` 必须是 `0–10`，默认 `6`；0 仅跳过可选文学质量评分，法律、安全、版权和用户硬约束四项硬闸门仍不可关闭。质量阈值和默认返修轮次由 [review-rubric.md](review-rubric.md) 的等级表推导；项目字段只在用户明确要求时覆盖返修轮次。

## `outline/outline.md`

使用 Markdown 正文和 Mermaid 代码块。文档头部至少记录：

```yaml
outline_version: 1
status: draft        # draft | in_review | revise | agent_approved | approved
based_on_requirements_hash: "sha256:..."
approved_by: null
approved_at: null
content_hash: "sha256:..."
```

批准后任何会改变核心因果、人物目标、世界规则或章节结果的修改都创建新版本。旧版本保留用于追溯。

## Chapter Packet 契约

一个任务包对应一个冻结的章版本，建议采用 Markdown frontmatter 加结构化章节。核心字段：

```yaml
schema_version: 1
packet_id: PKT-V01-S01-C001-v001
chapter_id: V01-S01-C001
outline_version: 1
packet_version: 1
status: frozen       # draft | frozen | superseded
input_hash: "sha256:..."
pov_character: char-lin
time_anchor: "第 2 日 21:10"
locations: [loc-old-port]
assigned_roles: [environment, character, dialogue]
review_level: 6
```

正文必须包括：章目标/开闭状态、前情、场景和节拍、可见环境、动物/植物/其他活物/死物、角色动作/目的/刚才做过什么、对白目标/潜台词/信息边界、正史依赖、伏笔、禁区和验收标准。使用 `chapter-packet.md` 模板。

## 写手输出契约

所有子写手输出同时提供正文和机器可集成的变更摘要：

```yaml
task_key: "{{run_id}}:V01-S01-C001:environment:1:0"
role: environment
packet_id: PKT-V01-S01-C001-v001
input_hash: "sha256:..."
status: produced      # produced | validated | rejected | committed
covered_beats: [B01, B02]
```

摘要至少列出：使用/新增事实、角色知识变化、位置与时间变化、物件变化、关系变化、伏笔变化、待核验内容。空列表也要保留，以区分“无变化”和“未检查”。

## 集成与连续性证据链

`chapter_integrator` 把候选正文保存为 `work/<chapter-id>/integrated.rNN.md`，同时保存 `integration-manifest.rNN.md`。manifest 至少记录 packet/hash、所有来源层/hash、节拍到来源的映射、接受/丢弃/变形内容、候选状态变化、未解决冲突和集成稿 hash。

`continuity_editor` 只读上述产物和已批准正史，把独立报告保存为 `continuity/<chapter-id>.rNN.md`。报告至少记录集成稿 hash、`pass | revise | blocked` 状态、证据化矛盾、警告、修复责任人、进入/退出状态、因果链和拟议 ledger deltas。总控在 `state/run-state.yaml` 的 `tasks` 中分别登记 integration manifest、continuity report 和最终 review report 的路径与 hash；三者不可互相替代。

## 连续性台账

台账只接收已批准章节产生的事实。每项具有稳定 `fact_id`：

```yaml
fact_id: F-000123
category: object_state
subject_id: obj-brass-key
value: "由 char-lin 持有，齿尖断裂"
valid_from: V01-S01-C001
valid_to: null
source: chapters/V01-S01-C001.md
status: canon         # proposed | canon | retired | contradicted
supersedes: null
```

事实变化新增记录并用 `supersedes` 关联，不删除历史。时间线、人物知识、伤病、位置、关系、物件、世界规则、秘密和伏笔都按同样原则维护。

## 审核报告契约

```yaml
review_id: REV-V01-S01-C001-r01
target_id: V01-S01-C001
target_hash: "sha256:..."
review_level: 6
round: 1
mode: scored          # scored | pass_through
decision: revise      # pass | revise | reject | escalate
quality_score: 78.4   # 0..100；pass_through 时为 null
pass_threshold: 80   # pass_through 时为 null
dimension_floor: 65  # pass_through 时为 null
dimension_floor_satisfied: true
hard_gates:
  legal: pass
  platform_safety: pass
  copyright: pass
  hard_user_constraints: pass
hard_gate_failure_count: 0
```

每条发现包含 `finding_id`、严重度、位置、证据、违反的约束/事实、负责人、修复目标和验收条件。`pass` 必须引用被审核稿的确切哈希，防止审核后内容被替换。

## 运行状态

`state/run-state.yaml` 是恢复入口；不要从文件时间戳猜进度。至少保存：

```yaml
schema_version: 1
run_id: RUN-{{id}}
project_id: novel-{{slug}}
phase: chapter_drafting
outline:
  version: 1
  status: approved
  agent_review_status: pass
  user_approval_status: approved  # pending | approved | not_required
  hash: "sha256:..."
current_chapter:
  id: V01-S01-C001
  packet_id: PKT-V01-S01-C001-v001
  packet_path: packets/V01-S01-C001.v001.md
  packet_hash: "sha256:..."
  character_output_path: work/V01-S01-C001/character.r00.md
  character_output_hash: "sha256:..."
  dialogue_output_path: work/V01-S01-C001/dialogue.r00.md
  dialogue_output_hash: "sha256:..."
  environment_output_path: work/V01-S01-C001/environment.r00.md
  environment_output_hash: "sha256:..."
  integrated_draft_path: work/V01-S01-C001/integrated.r00.md
  integrated_draft_hash: "sha256:..."
  integration_manifest_path: work/V01-S01-C001/integration-manifest.r00.md
  integration_manifest_hash: "sha256:..."
  continuity_report_path: continuity/V01-S01-C001.r01.md
  continuity_report_hash: "sha256:..."
  continuity_status: pass
  review_report_path: reviews/V01-S01-C001.r01.md
  review_report_hash: "sha256:..."
  approved_chapter_path: chapters/V01-S01-C001.md
  approved_chapter_hash: "sha256:..."
tasks: {}
last_committed_checkpoint: CP-{{id}}
next_action: collect_writer_outputs
next_gate: chapter_review
paused_reason: null
required_input: null
```

任务记录的键为稳定 `task_key`，值包含 `status`、`input_hash`、`output_path`、`output_hash`、`attempt`、`started_at`、`completed_at`。状态转换建议为 `queued → running → produced → validated → committed`，失败用 `failed` 并保留错误；修复后沿用同一幂等键增加 `attempt`。

阶段不可只靠枚举值自称完成：`chapter_integration` 至少要有任务包和三类专项写手产物；`continuity_review` 还必须有集成稿与 integration manifest；`chapter_review` 还必须有状态为 `pass` 的 continuity report；`chapter_revision` 或 `chapter_approved` 必须引用当前 review report，批准阶段还要引用正式章节。所有路径必须位于小说工作区内并配套真实 SHA-256。

## 事件与检查点

`events.jsonl` 每行一个追加事件：

```json
{"event_id":"E-000123","at":"{{ISO-8601}}","type":"chapter.approved","run_id":"RUN-...","entity_id":"V01-S01-C001","version":1,"hash":"sha256:...","actor":"review"}
```

事件日志用于追溯，不取代当前状态。检查点保存当时引用的版本和哈希，不必复制全部正文。只有在候选文件、审核结果与台账更新都完整后，才更新 `last_committed_checkpoint`。

## 幂等与恢复校验

1. 用规范化内容计算 `input_hash`；至少覆盖任务包、批准大纲版本、相关正史和用户约束。
2. 若 `task_key`、`input_hash` 和已验证输出哈希都匹配，复用输出。
3. 若任务包升级，只使引用旧包的未提交任务失效；已批准稿须走变更请求。
4. 若状态与文件不一致，以最近完整检查点和可验证哈希为准，标记 `needs_repair` 后局部重做。
5. 状态保存、章节提交和台账应用都应可重复执行：再次执行不得增加重复事实、重复章节或重复审核轮次。
6. 外部研究、提问和自动学习记录各自保存来源 ID/查询摘要；恢复时先查缓存，避免重复联网和重复写入 `guide.md`。

## 最小模板映射

| 模板 | 复制到 |
| --- | --- |
| `project.yaml` | 项目根目录 |
| `requirements.md` | 项目根目录 |
| `outline.md` | `outline/outline.md` |
| `world.md` | `canon/world.md` |
| `timeline.md` | `canon/timeline.md` |
| `guide.md` | `guides/<role>/guide.md` |
| `sources.yaml` | `research/sources.yaml` |
| `chapter-packet.md` | `packets/{{chapter-id}}.v001.md` |
| `writer-output.md` | `work/{{chapter-id}}/{{role}}.r00.md` |
| `chapter.md` | `work/{{chapter-id}}/integrated.r00.md`，批准后复制到 `chapters/` |
| `integration-manifest.md` | `work/{{chapter-id}}/integration-manifest.r00.md` |
| `continuity-report.md` | `continuity/{{chapter-id}}.r01.md` |
| `continuity-ledger.md` | `canon/continuity-ledger.md` |
| `review-report.md` | `reviews/` 下对应报告 |
| `state.yaml` | `state/run-state.yaml` |

初始化器另创建空的 `state/events.jsonl`。交互模式必须分别记录 `agent_review_status: pass` 与 `user_approval_status: approved`；自动模式使用 `user_approval_status: not_required`。两者不得合并成一个含糊的 `approved` 字段。
