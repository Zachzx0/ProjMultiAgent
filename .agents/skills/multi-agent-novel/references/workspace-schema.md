# 小说项目工作区与数据契约

本结构是 schema v3 的持久化契约；v1/v2 项目明确拒绝，不迁移、不修改。现有项目只有在 validator 能读取映射时才可使用等价目录。模板位于 `assets/novel-template/`。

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
│  └─ V01-S01-C001/v001/{core.yaml,beats.yaml,views/,packet-manifest.yaml}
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
schema_version: 3
project_id: novel-{{slug}}
title: "{{书名}}"
language: zh-CN
premise: "{{一句话故事}}"
review_level: 6
max_revision_rounds: 2
structure:
  planned_volumes: 3
  planned_chapters: 60
  planning_mode: rolling_wave
  detailed_horizon_chapters: 3
writing:
  pov: third_limited
  tense: past
  target_words_per_chapter: [3000, 5000]
constraints:
  required: []
  forbidden: []
  jurisdiction: null
  age_rating: null
quality_profile:
  primary_promises: []
  emphasis: []
  weight_overrides: {}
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
```

批准后任何会改变核心因果、人物目标、世界规则或章节结果的修改都创建新版本。旧版本保留用于追溯。实际字节哈希登记在 state/tasks，禁止把自引用 `content_hash` 写入被哈希文件。

`outline/story-ledger.md` 保存被批准计划中的 reader questions、hooks/payoffs、beliefs、mysteries、epoch transitions、consequence echoes 和 lore admission。它不是已发生事实；只有批准章节产生的 deltas 才进入 canon ledger。

## Chapter Packet 契约

一个任务包对应一个冻结的章版本，建议采用 Markdown frontmatter 加结构化章节。核心字段：

```yaml
schema_version: 3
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
active_modules: [hook_payoff, narrative_contract]
prose_owners: {B01: environment, B02: chapter_integrator}
lane_modes: {environment: prose, character: constraints, dialogue: fragments}
review_level: 6
```

正文必须包括：章目标/开闭状态、前情、场景和节拍、可见环境、动物/植物/其他活物/死物、角色动作/目的/刚才做过什么、对白目标/潜台词/信息边界、正史依赖、伏笔、禁区和验收标准。使用 `chapter-packet.md` 模板。

## 写手输出契约

所有被 packet 选中的子写手输出机器可集成的约束、片段或正文，并声明唯一 lane mode：

```yaml
task_key: "{{run_id}}:V01-S01-C001:environment:1:0"
role: environment
packet_id: PKT-V01-S01-C001-v001
input_hash: "sha256:..."
packet_hash: "sha256:..."
contract_hash: "sha256:..."
input_artifacts:
  outline: "sha256:..."
  canon: "sha256:..."
lane_mode: prose
status: produced      # produced | validated | rejected | committed
covered_beats: [B01, B02]
```

摘要至少列出：使用/新增事实、角色知识变化、位置与时间变化、物件变化、关系变化、伏笔变化、待核验内容。空列表也要保留，以区分“无变化”和“未检查”。

## 集成与连续性证据链

`chapter_integrator` 把候选正文保存为 `work/<chapter-id>/integrated.rNN.md`，同时保存 `integration-manifest.rNN.md`。manifest frontmatter 至少记录 packet/hash、实际选中来源层的 path/hash、节拍 prose owner、集成稿 path/hash、接受/丢弃/变形内容、候选状态变化和未解决冲突。未被 packet 选中的角色不得成为必填项。

`continuity_editor` 只读上述产物和已批准正史，把独立报告保存为 `continuity/<chapter-id>.rNN.md`。报告至少记录 `target_path`、精确 `target_hash`、packet hash、`pass | revise | blocked` 状态、证据化矛盾、警告、修复责任人、进入/退出状态、因果链和拟议 ledger deltas。总控在 `state/run-state.yaml` 的 `tasks` 中分别登记 manifest、continuity report 和 review report；三者不可互相替代。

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
  legal: {status: pass, notes: []}
  platform_safety: {status: pass, notes: []}
  copyright: {status: pass, notes: []}
  hard_user_constraints: {status: pass, notes: []}
hard_gate_failure_count: 0
```

每条发现包含 `finding_id`、严重度、位置、证据、违反的约束/事实、负责人、修复目标和验收条件。`pass` 必须引用被审核稿的确切字节哈希，防止审核后内容被替换。模板、reviewer TOML、`review_gate.py` 与 validator 统一使用这些小写机器字段。

## 运行状态

`state/run-state.yaml` 是恢复入口；不要从文件时间戳猜进度。至少保存：

```yaml
schema_version: 3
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
  specialist_outputs:
    environment: {path: work/V01-S01-C001/environment.r00.md, hash: "sha256:..."}
    dialogue: {path: work/V01-S01-C001/dialogue.r00.md, hash: "sha256:..."}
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
stale_artifacts: []
agent_memory_refs:
  - manifest_path: learning/corpus-a/RUN-001/memory-manifest.yaml
    manifest_hash: "sha256:..."
    review_path: reviews/memory-corpus-a-RUN-001.r01.md
    review_hash: "sha256:..."
    approved: true
    user_confirmation_event: E-MEM-001

# memory manifest: approved: true；artifacts: [{path, hash}]
# 确认事件必须 type: memory.approved、actor: user，并绑定 manifest hash。
validation_mode: script
last_committed_checkpoint: CP-{{id}}
next_action: collect_writer_outputs
next_gate: chapter_review
paused_reason: null
required_input: null
```

任务记录的键为稳定 `task_key`，值至少包含 `role`、`execution_mode`、`contract_hash`、`component_hashes`、`packet_hash`（集成/审查）、`input_artifacts`、`allowed_writes`、`output_path`、`output_hash`、`target_hash`、`status`、`stale_reason`、`attempt`、`started_at`、`completed_at`。状态转换建议为 `queued → running → produced → validated → committed`，失败用 `failed`；依赖变化用 `stale`；修复后沿用同一幂等键增加 `attempt`。进入 `chapter_integration` 前，被 packet 选择的每个输出都必须有且只有一个 matching task，状态为 `validated | committed`，并且 role、所消费的 component/contract hash、output hash 与 allowed writes 全部一致。

阶段不可只靠枚举值自称完成：`chapter_integration` 至少要有任务包和 packet 实际选择的已验证写手产物；`continuity_review` 还必须有集成稿与逐项绑定 selected layers 的 matching manifest；`chapter_review` 还必须有 target hash 匹配的 continuity PASS；`chapter_revision` 或 `chapter_approved` 必须引用当前 review report，批准阶段还要引用正文 hash 与 review target hash 一致的正式章节。所有路径必须位于小说工作区内并配套真实 SHA-256；任何当前依赖在 `stale_artifacts` 或 task status 为 `stale` 时立即阻塞。

v2 的机器章节 ID 采用 `C001` 或 `V01-S01-C001` 形式，文件名必须与 frontmatter `chapter_id` 完全一致。`complete` 的 final manifest 对每章登记 `{chapter_id, path, hash, review_path, review_hash}`，并绑定当前 outline/story-ledger/continuity-ledger；stale 集合必须为空、全部 task 已 committed、checkpoint 文件与 completion event 都绑定最终 manifest hash。

## 权威与单写者

- `requirements.md`：用户意图、硬约束与决定记录的权威源。
- `project.yaml`：执行配置，只引用已确认 requirements 版本/hash。
- approved outline/canon/chapters：内容事实。
- `run-state.yaml`：当前路由和阶段，不代替事实。
- `tasks`：artifact DAG 与完整性。
- `events.jsonl`：追加审计，不代替当前状态。

`novel_director` 串行提交 requirements/project 状态、run-state、events、checkpoints、批准章节和 canon。并行 writers 只写独占 layers 与 research proposals。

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

旧 schema v1 可由 validator 只读检查，但不得直接进入要求 packet/contract/lane/task v2 字段的生产阶段。使用 `migrate_novel_v1_to_v2.py --inspect` 查看缺口；`--apply --output` 只在新目录生成 v2 metadata，逐字节核对批准章节，并把无法证明完整 hash chain 的旧生产态暂停到人工/总控 rehydration。

## 无脚本时的等价验证

只有 Python 3 或 YAML 支持不可用时才允许 `validation_mode: manual`。手工检查至少覆盖：路径不越界；所有必需文件存在；packet 选择角色与 layer 一致；packet/layer/manifest/continuity/review/approved chapter 的实际 SHA-256 链一致；四项硬门有显式证据；旧报告未绑定新正文；当前阶段的所有任务状态合法；complete 具有 final manifest、final review、唯一章节 ID 集、无 blocker/overdue mandatory promise 和最后 checkpoint。报告必须明确哪些检查无法执行。

## v3 组件依赖与轻量交接

[exchange.md](exchange.md) 定义独立 novel-handoff/v3。project.yaml 和 state/run-state.yaml 为 v3；
review-report 的独立评分 schema 2.0 保持不变，不与工作区版本混同。
current_chapter.packet_path 指向 packet-manifest.yaml；packet_hash 仍绑定 manifest 字节，用于集成/审核。
specialist layer 和 task 使用 component_hashes 判断是否可复用，不再要求全局 packet_hash 相同。
既有正文、审核和 state artifact 的哈希继续使用 sha256: 前缀；新 exchange 引用与组件哈希使用无前缀小写摘要。

outline_writer 写 specification，一次调用 novel_exchange.py packet <workspace> --request <request.json>：
request 含 output_directory（如 packets/V01-S01-C001/v001）和 specification；
specification 含 chapter_id、contract_hash、core、beats、assigned_roles、lane_modes、prose_owners、role_beats。
beats 是 Beat ID 到 public 事件字段及 roles 对象的映射。工具分离公共 Beat 与角色专属细节，
确定性生成 core.yaml、beats.yaml、views/<role>.yaml 和 packet-manifest.yaml，拒绝覆盖已有版本。
core 包含原 packet 的公共目标、开头/结尾状态、POV、硬约束、禁泄露、相关 canon/guide 引用和验收标准。
场景空间、动物植物物件、人物当下行动/目的/知识、对白目标等细节进入对应 Beat roles，不遗漏原 packet 的必需信息。

manifest.schema 为 novel-packet/v3；components 映射 key → path、selector（可选）、sha256；
role_dependencies 显式列出每个角色使用的 core、view:<role> 和 beat:<ID>。
component 哈希针对规范化 JSON 语义值计算，保留数组顺序；无关 YAML 空白变化不会使 layer 失效。
layer frontmatter 与 task 登记实际 component_hashes；canon/guide 来源还须用 input_artifacts 单独绑定。
role view 由工具提取，禁止 Agent另写一份相同摘要。审查不得只读 delta 代替必要正文。

tasks 可记录 depends_on_tasks；novel_exchange.py stale 返回变化组件的直接消费者及所有后代，
director 据此更新状态。集成、continuity、review 仍绑定当前完整字节哈希，修改正文必须重新审核。
core._packet_contract 由工具生成，绑定 contract_hash、assigned_roles、lane_modes、prose_owners、role_beats。
所有权与公共契约变化会使 core 消费者失效；manifest 单独篡改所有权或依赖集不能通过校验。
