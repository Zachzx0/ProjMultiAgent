---
schema_version: 2
task_key: "{{run-id}}:{{chapter-id}}:{{role}}:{{packet-version}}:{{revision-round}}"
role: "{{environment|character|dialogue|specialist}}"
packet_id: "PKT-{{chapter-id}}-v001"
packet_hash: "sha256:{{hash}}"
component_hashes: {}
contract_hash: "sha256:{{hash}}"
input_hash: "sha256:{{hash}}"
input_artifacts: {}
lane_mode: "{{constraints|fragments|prose}}"
status: produced
covered_beats: ["{{B01}}"]
---

# {{role}} 写手交付

## 本层交付

{{按 lane_mode 写约束、片段或唯一 prose-owner 正文}}

## 状态变化

- 使用的正史事实：[]
- 提议新增事实：[]
- 角色知识变化：[]
- 时间/位置变化：[]
- 身体/情绪变化：[]
- 物件/环境变化：[]
- 关系变化：[]
- 伏笔推进/回收：[]

## 集成交接

- 与前一节拍的接点：{{内容}}
- 与后一节拍的接点：{{内容}}
- 需其他写手保持不变：{{内容}}
- 无法满足或待核验：{{内容或“无”}}
- 未写入正文的提案：{{内容或“无”}}
