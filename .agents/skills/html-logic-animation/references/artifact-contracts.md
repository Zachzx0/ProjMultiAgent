# 任务包与产物契约

## 运行工作区

默认布局：

    animations/<slug>/
    ├── request.md
    ├── traceability.json
    ├── state/{exchange.json,inbound-calls/,outbound-calls/,external-results/,handoffs/}
    ├── run-manifest.yaml
    ├── decisions.md
    ├── sources/
    │   └── manifest.md
    ├── logic/
    │   ├── terminology.md
    │   ├── candidates.md
    │   ├── selection.yaml
    │   └── chains/
    │       └── <LC-ID>.md
    ├── storyboard/
    │   └── scene-plan.md
    ├── lessons/
    │   └── <LC-ID>/
    │       ├── 2d/
    │       │   ├── lesson.ts
    │       │   └── lesson-manifest.yaml
    │       └── 3d/
    │           ├── lesson.ts
    │           └── lesson-manifest.yaml
    ├── app/
    │   └── <generated host source>
    ├── validation/
    │   ├── scenes/
    │   ├── integration/
    │   └── summary.md
    ├── dist/
    │   └── index.html
    ├── run-report.md
    ├── workspace.json             # 可保留的机器可读索引
    └── library-snapshot.json      # 可保留的只读库快照

全新运行先用 Python 3 执行 scripts/init_animation.py。初始化器拒绝覆盖已有目标，将 assets/animation-project starter 复制到 app/，创建根目录结构，并把 workspace.json 的 project 设为 app。模板自身 animation.config.json 的 outDir 默认为 dist；复制到运行工作区后初始化器将其设为 ../dist，使 app/ 的 Vite build 写到工作区根 dist/。

用户指定其他工作区时保持相同的逻辑边界。所有规范化输出路径必须留在该工作区内，拒绝父目录穿越和两个任务映射到同一文件。默认库目录与用户来源目录均为只读输入，不属于 allowed_writes。workspace.json 和 library-snapshot.json 可以保留用于确定性脚本与恢复，但不能替代 run-manifest.yaml 和 sources/manifest.md。

## 运行清单

run-manifest.yaml 的 schema_version 为 2。轻量交接与跨域入口见 [exchange.md](exchange.md)。至少记录：

- schema_version、run_id、slug、status、phase 和 next_action；
- prompt 快照或引用、目标受众和用户硬约束；
- source roots、source snapshot 和 tutorialAnimGen 版本/哈希；
- original_base_model、model_ladder 和所有角色解析；
- render_modes、选择模式、用户选定的 LC-ID；
- Agent 实例、任务 ID、输入、输出、状态和重试次数；
- frozen logic chain versions 与依赖它们的 Lesson；
- validation gates、最后通过的 gate 和未解决失败；
- final_html、物理单文件状态和交付警告。

状态使用：

    intake
    discover
    analyze
    logic_frozen
    draw
    scene_validation
    integrate
    final_validation
    complete
    blocked

phase 转换后立即保存。恢复时比较输入哈希、逻辑链版本和输出哈希；未变化且已通过的产物可以复用，不能覆盖用户修改或重新生成全部文件。

## Agent 任务包

每次派发用目标、硬约束和可寻址引用，不依赖完整父会话；运行级详情不重复内联。显式模型覆盖时使用 fork_turns: "none" 或有限最近轮次。至少包含：

    run_id
    task_id
    role
    phase
    original_base_model
    model_ladder
    requested_level
    effective_level
    resolved_model
    execution_mode
    prompt_ref
    source_refs
    input_artifacts
    frozen_chain_versions
    render_mode
    tutorial_anim_root
    allowed_reads
    allowed_writes
    forbidden_writes
    acceptance_criteria
    output_contract
    retry_index

叶子 Agent 不再委派。发现模型、来源、版本、路径或逻辑链冲突时返回 BLOCKED，并指出冲突字段；不要自行改变输入、扩大目录或写中央文件。

## 所有权

| 产物 | 唯一写入者 |
| --- | --- |
| request、run-manifest、decisions、source manifest | html_animation_director |
| 单个 LC-ID 推导文件 | 被分配的类型化逻辑分析 Agent |
| scene-plan | html_animation_director |
| 单个 LC-ID/2d Lesson | 一个 html_animation_2d_executor 实例 |
| 单个 LC-ID/3d Lesson | 一个 html_animation_3d_executor 实例 |
| 单份 validation 报告 | 对应验证 Agent 实例 |
| app、dist/index.html、validation/summary、run-report | html_animation_director |

所有权转交必须先停止旧执行者，在 decisions.md 记录原因和新 owner；不能并发抢写。

## 来源清单

sources/manifest.md 对每个实际采用的来源记录：

- source_id；
- 本地相对路径或网页 URL；
- 来源类型和所有者；
- 哈希、revision 或访问日期；
- 使用的符号、段落或事实；
- 权威性和置信度；
- 是否含敏感信息；
- 冲突、排除或无法读取原因。

最终 HTML 使用稳定 source_id 或安全的相对说明，不暴露不必要的绝对本机路径。

## 可审计推导说明

每个 logic/chains/<LC-ID>.md 使用稳定步骤 ID，不记录隐藏思维过程。推荐格式：

    ---
    schema: html-logic-animation.logic-chain/v1
    chain_id: LC-MATH-001
    title: <title>
    domain: mathematics
    version: 1
    status: frozen
    priority: critical
    selected_by: user
    render_modes: [2d, 3d]
    depends_on: []
    source_refs: [SRC-001]
    ---

    # 一句话理解

    # 教学目标和结束结果

    # 输入、定义和假设

    # 推导台账

    | Step ID | 依赖 | 输入事实/状态 | 规则或操作 | 可审计结果 | 动画表达 | 验证预言 | 来源 |
    | --- | --- | --- | --- | --- | --- | --- | --- |
    | S01 | - | ... | ... | ... | ... | ... | SRC-001 |

    # 不变量

    # 分支、边界条件和反例

    # 场景映射

    # 证据、不确定性和未决项

    # 变更记录

每一步必须能由来源、定义、公式、测试向量或已声明假设支持。不要写“经过深入思考”“显然可得”或无法验证的大段心智叙述。推断与事实分开；低置信度且会改变动画结论的步骤不能冻结。

逻辑链被冻结后，内容哈希和 version 写入 run manifest。修改冻结链时 version 递增，并把所有引用旧版本的 storyboard、Lesson 和验证报告标为 stale。

## 场景计划

storyboard/scene-plan.md 为每条入选链记录：

- LC-ID、步骤范围和纳入原因；
- scene_id 与稳定顺序；
- 一句话教学意图；
- 开始状态、结束状态和不变量；
- 关键帧、预计时长和 narration；
- 2D、3D 或两者；
- 画面对象、标签、代码行和变量；
- 验证预言；
- 无动画时的文字或静态图回退；
- 负责的执行任务 ID。

总控重要链与用户选择链取并集。没有进入 selection.yaml 的候选链不应消耗绘制任务。

## Lesson manifest

每个 lesson-manifest.yaml 至少记录：

    lesson_id
    chain_id
    chain_version
    render_mode
    renderer
    task_id
    owner
    source_file
    source_hash
    semantic_frame_ids
    duration_ms
    node_ids
    entry_state
    exit_state
    checkpoints
    deterministic_seed
    required_controls
    build_status
    validation_status

同时生成 2D 和 3D 时，两份 manifest 的 semantic_frame_ids 应可一一映射；允许实际动作数不同，不允许省略关键逻辑步骤。

## 覆盖矩阵

唯一 traceability.json 由 director 串行维护；验证 summary 由工具投影生成：

    LC Step
      → Scene
      → Lesson/Frame
      → Node/可见说明
      → 验证预言
      → Validator report
      → Status

所有 critical LC Step 必须至少有一个可见表达和一个通过的验证预言。只有旁白出现但画面表达与其矛盾，仍视为失败。

## 验证报告

验证者只能在分配的 validation 路径写报告。每份报告包含：

    report_id
    validator_role
    validator_task_id
    artifact_path
    artifact_hash
    chain_id
    chain_version
    validation_round
    criteria
    findings
    verdict
    generated_at

每条 finding 包含稳定 criterion_id、severity、expected、actual、evidence、reproduction、owner、failure_signature 和建议修复范围。verdict 只能是 PASS、PASS_WITH_WARNINGS 或 FAIL。

## 最终 HTML

dist/index.html 是唯一可分发文件，必须：

- 物理内联所有必需 CSS、JavaScript 和资源；
- 不依赖 CDN、远程字体、本地库路径或 dist/assets；
- 只包含已冻结、已选择且通过场景验证的 Lesson；
- 具有统一导航、播放、暂停、步骤、重置、速度和模式切换；
- 在 2D/3D 同时存在时保持逻辑步骤和结论一致；
- 提供文字推导、来源说明和 reduced-motion 降级；
- 不包含密钥、绝对源码路径或非必要完整源码；
- 通过最终逻辑、视觉、运行时和物理单文件验证。

如果某个必需 Lesson 失败，不能从页面中静默删除后声称完成。只有用户明确接受缩减范围后，才更新 selection、decisions 和运行状态并重新验证。

## v2 可执行验证契约

traceability.json.schema = html-animation-traceability/v2，包含 steps、lessons、reports 数组。
steps 条目：step_id、scene_id、critical、oracle、mappings；mapping 条目：lesson_id、frame_id、visible_ids、report_ids。
lessons 条目：lesson_id、chain_id、chain_version、chain_ref（本地冻结链路径/哈希）、render_mode、artifact（业务 Lesson 路径/哈希）、semantic_frame_ids。
reports 为报告文件 path/sha256 引用。链有外部来源时由本地冻结链保留外部引用及已核验的必要推导，不重写原始完整报告。

验证报告使用严格 JSON，schema = html-animation-validation/v2。字段为 report_id、validator_role、gate（G1..G6）、
criteria_set、criteria_hash、artifact（path/sha256）、checked_ids、evidence_refs、verdict、findings（PASS 可省略）。
PASS 也必须有可复核 evidence_refs；报告的 criteria_hash 绑定采用的标准版本。FAIL 必须有 major/critical finding，
finding 包含 criterion_id、severity、expected、actual、evidence、reproduction、owner、failure_signature。
PASS_WITH_WARNINGS 仅有 warning。最终两类 G6 报告绑定 dist/index.html 的精确哈希；压缩回执不减少检查覆盖。
run-manifest.frozen_logic_chains 每项包含 chain_id、version、artifact（path/sha256）、critical_step_ids。
每个所选冻结链需要绑定该链哈希的 G1；所有 critical_step_ids 在每种必需模式下都有映射。
G5 按 chain ID 检查，evidence_refs 必须包含两种当前 Lesson 的 artifact 引用。
traceability.reports 只列当前适用报告，历史报告保留在目录但移出当前索引；任何当前 FAIL 都阻止最终验收。
