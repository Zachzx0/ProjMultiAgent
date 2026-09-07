---
schema_version: 2
manifest_id: "INT-{{chapter-id}}-r00"
chapter_id: "{{chapter-id}}"
packet_id: "{{packet-id}}"
packet_hash: "sha256:{{hash}}"
contract_hash: "sha256:{{hash}}"
integrated_draft: "work/{{chapter-id}}/integrated.r00.md"
integrated_hash: "sha256:{{hash}}"
source_artifacts: {}
prose_owners: {}
status: produced
---

# {{chapter-id}} 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | {{路径}} | {{hash}} | {{hash}} | {{accepted / partial / rejected}} |
| dialogue | {{路径}} | {{hash}} | {{hash}} | {{accepted / partial / rejected}} |
| environment | {{路径}} | {{hash}} | {{hash}} | {{accepted / partial / rejected}} |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| {{B01}} | {{SC01}} | {{角色/对白/环境}} | {{内容}} |

## 候选状态变化

- 人物、位置、物件、知识、关系、世界规则、伏笔：{{内容或“无”}}

## 丢弃、变形与冲突

- 丢弃或变形内容及原因：{{内容或“无”}}
- 未解决冲突：{{内容或“无”}}
- 下一动作：continuity_editor
