# 任务包与产物契约

## 工作区

    code-analyses/<slug>/
    ├── analysis.json
    ├── decisions.md
    ├── inventory/
    │   ├── project-tree.md
    │   └── files.json
    ├── syntax/
    │   ├── manifests/
    │   ├── cpp/
    │   ├── python/
    │   ├── csharp/
    │   ├── typescript/
    │   └── go/
    ├── diagrams/
    │   ├── class-diagram.md
    │   └── modules/
    ├── logic/
    │   ├── reasoning-chains.md
    │   ├── selection.json
    │   ├── candidates/
    │   └── chains/<LC-ID>/
    │       ├── chain.md
    │       ├── flowchart.md
    │       ├── sequence.md
    │       └── animation/
    │           ├── dist/index.html
    │           └── index.html（仅降级模式）
    ├── state/run-state.json
    └── SUMMARY.md

语法报告在语言目录下保留源码相对目录并追加 .analysis.md。所有规范化路径必须留在分析工作区内，拒绝绝对路径、父目录穿越和两个源文件映射到同一输出的情况。

analysis.json 是运行清单，至少记录：源码绝对路径、源码 Git revision 或 unavailable、工作区状态、范围、排除规则、原始基础模型、已确认模型阶梯、角色模型映射、annotation_mode、动画策略、用户重点、源码只读标记、创建时间和 schema_version。

inventory/files.json 必须是可校验清单，顶层含 schema_version、source_root、generated_at 和 files。每个 files 项至少含 source_path、normalized_path、language、classification、sha256、line_count、shard_id、output_path 和 exclusion_reason；classification 只能是 included、excluded、unsupported、binary、generated 或 sensitive_skipped。未适用字段写 null，不删除字段。不得把疑似令牌、私钥、口令或连接串的值复制进清单或 Markdown；只记录敏感类别、路径和 sensitive_skipped 状态。

state/run-state.json 的 phase 只能在 initialized、await_model_scope_confirmation、inventory、syntax_analysis、class_and_logic_analysis、await_chain_selection、chain_deep_dive、summary_validation、complete、blocked 中取值，并记录 next_action、completed_task_ids、failed_task_ids、selected_chain_ids、director_nominated_chain_ids、source_snapshot 和 updated_at。logic/selection.json 至少记录 schema_version、candidate_ids、user_selected_ids、director_nominated_ids、selection_mode、selected_at 和 selection_evidence；总控推荐不得冒充用户选择。

## Agent 任务包

每次派发使用自包含数据，不依赖 Agent 猜测父会话。至少包含：

- analysis_workspace、task_id、phase、source_root；
- scope、source_snapshot、original_base_model、model_ladder；
- role、model_offset、resolved_model、capped；
- files 或 input_artifacts、user_focus；
- allowed_writes、forbidden_writes、acceptance_criteria；
- output_contract、execution_mode、retry_index。

叶子 Agent 不得再委派。若字段矛盾、源哈希变化或写入路径越界，返回 BLOCKED；不要擅自扩大范围。

## 单文件语法报告

每个 .analysis.md 按以下顺序包含：

1. 元数据：源路径、语言、哈希、分片 ID、状态、annotation_mode；
2. 一句话文件作用；
3. 导入、依赖、导出和外部接口；
4. 类型、函数、方法、继承、实现和组合关系；
5. 带注释代码：full 模式覆盖完整源码，structural 模式说明省略范围；
6. 状态变化、I/O、副作用、资源生命周期、并发和错误处理；
7. 入站与出站调用；
8. 源码相对路径、行号和符号证据；
9. 推断、置信度、无法解析内容与未决问题。

分片清单记录任务 ID、语言、输入文件、输出文件、源哈希、状态、失败原因和覆盖统计。规范格式使用 `coverage` 数组；每项是 `{"source_path": "src/app.py", "source_line_count": 20, "covered_line_ranges": [{"start": 1, "end": 20}]}`。校验器也兼容 `coverage: {"src/app.py": {"source_line_count": ..., "covered_line_ranges": [...]}}` 的索引形式。范围端点均包含；full 模式合并后必须无重叠、无倒序，并覆盖源文件 1..source_line_count。结构化模式允许空档，但必须逐段写明 omission_reason。语法 Agent 不写项目级结论或中央文件。

## 类图

diagrams/class-diagram.md 包含：

- 范围和不在图中的内容；
- 一个 Mermaid classDiagram 代码块；
- 图中节点/边到源路径、行号和符号的证据表；
- 真实关系类型：继承、实现、组合、聚合、依赖；
- 无传统类语言的包、接口、结构体和函数拥有关系说明；
- 过大时的模块拆图链接与低置信度项。

不要仅凭同名方法推断继承，不要把运行时调用画成静态继承。

## 逻辑调用链

logic/reasoning-chains.md 中每条候选链具有稳定 ID，并至少包含：

- 一句话理解；
- 用户重点匹配与总控推荐理由；
- 入口、结束结果、参与模块；
- 有序的调用、数据、状态、分支、错误、重试和并发步骤；
- 每一步的源码证据与置信度；
- complexity、importance、evidence_strength；
- 推荐的流程图、时序图和动画类型。

深化后的 chain.md 还要记录入选原因、完整边界、前置条件、后置状态、异常路径和未验证推断。该产物只解释程序逻辑，不含模型隐藏思维过程。

## Mermaid 图

- class-diagram.md 只含 classDiagram；
- flowchart.md 至少含一个 flowchart TD、LR、RL 或 BT；
- sequence.md 至少含一个 sequenceDiagram；
- 节点 ID 使用简单 ASCII，显示文字可用引号；
- 图后附证据映射表；
- 图示只转换冻结 chain.md 或语法产物中的事实，发现缺口就退回逻辑 Agent。

## HTML 动画

优先把冻结 chain.md 交给 html_animation_director，并把该链的 animation/ 作为它的输出工作区；正式产物是唯一的 animation/dist/index.html。动画系统未加载时，才用 assets/html-animation-template/ 生成唯一的 animation/index.html，并在状态中标记 fallback。两种模式的最终 HTML 都必须自包含、离线可用、无 CDN、无远程字体和追踪，并至少提供播放、暂停、上一步、下一步、重置、速度控制、步骤标题、文字说明、源码证据入口、键盘可用性和 prefers-reduced-motion 支持。

2D 可用 HTML/CSS/SVG/Canvas；3D 可用原生 Canvas/WebGL，但第三维必须表达真实空间含义。动画失败时仍保留对应 Mermaid 静态图。不得把源码、密钥或绝对本机路径嵌入可分享的 HTML。

## SUMMARY.md

除标题外，主体严格使用模板中的以下中文标题和顺序：

    # <项目名> 代码分析总结

    ## 1、一句话描述

    ## 2、文件夹结构以及对应的描述

    ## 3、类图

    ## 4、总控认为重要以及用户主动选择的逻辑推理链描述

第 2 节含限定深度的目录树和“路径、作用、关键入口”表。第 3 节内嵌整体 Mermaid classDiagram。第 4 节取总控重要链与用户主动选择链的并集并去重；每条链含一句话理解、纳入原因、入口与结果、调用顺序、关键证据、内嵌流程图、内嵌时序图，以及按需动画的相对链接、可选 iframe 和静态回退图。

诊断日志、未选候选和分片详情留在各自文件，不打乱这四节顺序。
