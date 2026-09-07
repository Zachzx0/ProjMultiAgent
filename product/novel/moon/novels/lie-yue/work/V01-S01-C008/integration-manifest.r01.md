---
schema_version: 2
manifest_id: "INT-V01-S01-C008-r01"
chapter_id: "V01-S01-C008"
packet_id: "PKT-V01-S01-C008-v001"
packet_hash: "sha256:f3133b047ee1eb85228fd96804f7f07c9ff74ee427c163cd644a929b3be0b62d"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C008/integrated.r01.md"
integrated_hash: "sha256:5be130a4f1a39a7b9fed70a4f39445bd98087c0be1e9e14cfd609e2891315cfd"
source_artifacts:
  environment: {path: "work/V01-S01-C008/environment.r00.md", hash: "sha256:029606ab831d5c9889db48d467e16ff3070fd26e1e3bdbaf12339ce7923c86f5"}
  character: {path: "work/V01-S01-C008/character.r00.md", hash: "sha256:31d4ddef3d16265e9203319c600f8b9991cf59b5e6cfb079400a51688ee774d6"}
  dialogue: {path: "work/V01-S01-C008/dialogue.r00.md", hash: "sha256:fd825ecbda533abbddf0cdc4aac5babeb63e1f5d02c7810257bb07c21c9a6bdc"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
  B05: environment
  B06: environment
  B07: environment
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C008 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C008.r01.md 的 F01..F08 与 director 裁决）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| F01 | 号码来源改“两年前电台念出的一串数字”（packet 偏离登记：原“匿名硬盘边角备注”作废；C007 硬盘在门多萨处，沈砺无接触渠道） | L42/L28 |
| F02 | “守了一年多”→“守了两年多” | L34 |
| F03 | 预警“一分钟内”→“很快”；莫斯科补 22:10 锚点 | L40/L52 |
| F04 | “月面望远镜”→“对准月面的公共望远镜频道” | L108 |
| F05 | 无面人不直接出场（director 裁决：客户通话+集团口径侧写） | — |
| F06 | 哈珀段限知场景（director 裁决保留） | L88-100 |
| F07 | 热线对话移至 22:18 全球接管前 | L46-62/L78 |
| F08 | “从未写入任何东西的空白盘”（登记新事实） | L98 |

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C008/character.r00.md | sha256:31d4ddef… | accepted |
| dialogue | work/V01-S01-C008/dialogue.r00.md | sha256:fd825ecb… | accepted |
| environment | work/V01-S01-C008/environment.r00.md | sha256:029606ab… | accepted |

## 候选状态变化（沿用 r00 清单 + continuity r02 提案）

- 登记新事实：电台念号（2055 年内广播）；哈珀空白盘。
- 伏笔：HK-007 paid（C008）；HK-009 open；BL-002 反转推进；BL-001 美方内部确认。
- 时间锚点：22:17 预警/22:18 拨号/莫斯科 22:10/23:00 充能/22:50 归零（帧约定：按“不同时区”本地时读法，批准时登记 canon/timeline）。
- 人物：沈砺↔门多萨共线；哈珀被监视+空白盘。
- 物件：obj-radio2 已响；obj-panel 坐标改写；obj-mooncam 裂缝。

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity 链 r01 revise→r02 pass 已闭合）
