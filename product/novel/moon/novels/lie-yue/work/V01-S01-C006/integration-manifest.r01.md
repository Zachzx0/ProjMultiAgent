---
schema_version: 2
manifest_id: "INT-V01-S01-C006-r01"
chapter_id: "V01-S01-C006"
packet_id: "PKT-V01-S01-C006-v001"
packet_hash: "sha256:52b756a0a35d3a3e81cfb94e1d04e94ba4e13ce3aef109a156f53c499aab3b5c"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C006/integrated.r01.md"
integrated_hash: "sha256:8e05d445f903d3af57d5b9e0bb5eca225d0b53f7aac27abb626275818c8d0801"
source_artifacts:
  environment: {path: "work/V01-S01-C006/environment.r00.md", hash: "sha256:5b5f438c02fdd746242d38f279e470e57aa6397e7d1f02fe5dab64b9abb0b289"}
  character: {path: "work/V01-S01-C006/character.r00.md", hash: "sha256:ade03fb391d8f9093786c6e245e42c86b5f09c9a562eb00043c30088c805366b"}
  dialogue: {path: "work/V01-S01-C006/dialogue.r00.md", hash: "sha256:cdd371728801a117ea731222691979b2c4c2fdc0d8762e992aee111d05860f8a"}
prose_owners:
  B01: environment
  B02: environment
  B03: chapter_integrator
  B04: environment
  B05: chapter_integrator
  B06: environment
  B07: environment
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C006 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C006.r01.md 的 CON-F01..F05）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| CON-F01 | “氢-3”→“氦-3” | L22 |
| CON-F02 | 监听站句改“他并不知道……”（限知修复） | L84 |
| CON-F03 | 拜访段删“电台的事”（时序修复） | L82 |
| CON-F04 | 赵大鹏短信收件人林晚→妻子 | L56 |
| CON-F05 | 宣言标题《月球之殇》点名 | L84 |

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C006/character.r00.md | sha256:ade03fb3… | accepted |
| dialogue | work/V01-S01-C006/dialogue.r00.md | sha256:cdd37172… | accepted |
| environment | work/V01-S01-C006/environment.r00.md | sha256:5b5f438c… | accepted |

## 候选状态变化（沿用 r00 清单 + continuity r02 提案）

- 人物：沈砺（三线索焊接、持 obj-radio2）；何远/林晚/赵大鹏死亡；周继元（“装睡者”判断）。
- 物件：obj-mail2、obj-badges、obj-radio2。
- 伏笔：HK-007 opened（窗口 C008——C008 候选已兑现）；MY-002 advanced；BL-002 advanced（六国定性）；BL-001 铺垫；W06 验证记录。

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity 链 r01 revise→r02 pass 已闭合）
