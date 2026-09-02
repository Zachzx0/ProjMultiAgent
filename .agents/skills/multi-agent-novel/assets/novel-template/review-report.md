---
schema_version: 2
review_id: "REV-{{target-id}}-r01"
target_id: "{{target-id}}"
target_hash: "sha256:{{hash}}"
review_level: {{review-level}}
round: 1
mode: "{{scored | pass_through}}"
decision: "{{pass | revise | reject | escalate}}"
quality_score: "{{0..100 | null}}"
pass_threshold: "{{0..100 | null}}"
dimension_floor: "{{0..100 | null}}"
dimension_floor_satisfied: "{{true | false | null}}"
repairability: "{{repairable | prohibited_core | needs_human | not_applicable}}"
hard_gates:
  legal: {status: "{{pass | fail | unknown}}", notes: []}
  platform_safety: {status: "{{pass | fail | unknown}}", notes: []}
  copyright: {status: "{{pass | fail | unknown}}", notes: []}
  hard_user_constraints: {status: "{{pass | fail | unknown}}", notes: []}
hard_gate_failure_count: "{{0..4}}"
dimensions: {}
reviewed_at: "{{ISO-8601}}"
---

# {{target-id}} 审核报告

## 结论

- 结论：`pass / revise / reject / escalate`
- 模式：`scored / pass_through`
- 总分：{{0–100；pass_through 时为 null}}
- 一句话理由：{{内容}}
- 返修轮上限 / 当前轮：{{上限}} / {{当前轮}}

## 不可关闭的硬门禁

| 门禁 | 状态 | 证据/处理 |
| --- | --- | --- |
| 法律 | {{pass / fail / unknown}} | {{内容}} |
| 平台安全 | {{pass / fail / unknown}} | {{内容}} |
| 版权 | {{pass / fail / unknown}} | {{内容}} |
| 用户硬约束 | {{pass / fail / unknown}} | {{内容}} |

## 分项评分

| 维度 | 分数 | 证据/说明 |
| --- | ---: | --- |
| brief_fulfillment | {{分数}} | {{内容}} |
| logic | {{分数}} | {{内容}} |
| continuity | {{分数}} | {{内容}} |
| character_consistency | {{分数}} | {{内容}} |
| language | {{分数}} | {{内容}} |
| pacing | {{分数}} | {{内容}} |
| facts_world | {{分数}} | {{内容}} |
| dialogue_environment | {{分数}} | {{内容}} |

## 发现与返修单

| Finding ID | 严重度 | 位置 | 证据 | 违反的约束/事实 | 负责人 | 修复目标 | 不可破坏内容 | 验收条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R01-F01 | major | {{段落/节拍}} | {{内容}} | {{ID/规则}} | {{outline/environment/character/dialogue/integrator}} | {{内容}} | {{内容}} | {{可验证条件}} |

## 通过/重审条件

- 必须修复：{{finding-id}}
- 可选建议：{{内容}}
- 需要用户决定：{{内容或“无”}}
- 下一动作：{{commit / targeted_revision / outline_change / ask_user}}

## 审核追踪

- 输入任务包：{{packet-id / hash}}
- 批准大纲：{{version / hash}}
- 连续性台账：{{version / hash}}
- 上一批准章节：{{chapter-id / hash 或“无”}}
