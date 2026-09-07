---
schema_version: 2
manifest_id: "INT-V01-S01-C010-r02"
chapter_id: "V01-S01-C010"
packet_id: "PKT-V01-S01-C010-v001"
packet_hash: "sha256:dc4f90bba636bb65f741b0089c2370a344e315d1b4227a52fd168ae7c648e1ad"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C010/integrated.r02.md"
integrated_hash: "sha256:339d204b8ee61a0ad33bb0f3c29b2edf420a9dc41c9c0c5c75b72fbac32960f4"
source_artifacts:
  environment: {path: "work/V01-S01-C010/environment.r00.md", hash: "sha256:f936e2bc2d065617f65413c8e079246ff2e72c5908ee5fc13858ce395319ecfe"}
  character: {path: "work/V01-S01-C010/character.r00.md", hash: "sha256:2112b9d7a2b021a8bca7b006b08911f9b6965cb8074ce33cb44e412fb9e1cec4"}
  dialogue: {path: "work/V01-S01-C010/dialogue.r00.md", hash: "sha256:144708da497b3fac7e123df77cdf4120ff09eb409ebd5c4a50da9c2d716315f4"}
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

# V01-S01-C010 章节整合清单（r02）

## 返修轮 r02 变更（依据 reviews/V01-S01-C010.r01.md 的 R01-F01/F02/F03/F05）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| R01-F01 | “窗外，地球从月平线上升起来”→“地球不在这里的天上，它悬在月亮的另一面”（月背不可见地球，对齐 C001 正史与潮汐锁定） | L102 |
| R01-F02 | “十七年前”→“三十年前”（合同正史=2035–2038） | L114 |
| R01-F03 | “中方科考领队”→“中方月面考古领队” | L18 |
| R01-F05 | 第二处“像有人在问，也像有人在等”→“像一次呼吸，也像一声轻唤” | L110 |

- r01 修复（CON-F01..F08）沿用 r01 manifest 记录。
- R01-F04/F06/F07/F08 登记义务：密钥强度张力、D02 隐式覆盖、C009 依赖（C009 已批准，L70/L102/L116 勾连锁定）、取整口径与 contract_hash TBD 登记。

## 来源层与哈希（同 r00/r01）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C010/character.r00.md | sha256:2112b9d7… | accepted |
| dialogue | work/V01-S01-C010/dialogue.r00.md | sha256:144708da… | accepted |
| environment | work/V01-S01-C010/environment.r00.md | sha256:f936e2bc… | accepted |

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：continuity r03（target_hash 更新核验）→ review r02
