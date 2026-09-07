---
schema_version: 2
manifest_id: "INT-V01-S01-C009-r01"
chapter_id: "V01-S01-C009"
packet_id: "PKT-V01-S01-C009-v001"
packet_hash: "sha256:a4998f2fc277b445f1ae7366f005fad2054c18e2503722460c3ea0d13dbd984d"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C009/integrated.r01.md"
integrated_hash: "sha256:b76ece8c188a7b14259f27421c7ef84c66a5727a60adfb2a61729841a861fc72"
source_artifacts:
  environment: {path: "work/V01-S01-C009/environment.r00.md", hash: "sha256:8a33a0b8c452e441923164ce45724bc125f8444ec96c7b680136bca44217d93d"}
  character: {path: "work/V01-S01-C009/character.r00.md", hash: "sha256:ebdd2f12dc1a62e49de0341d40154ffd9388078074841dc67827c0dd43e9cd6c"}
  dialogue: {path: "work/V01-S01-C009/dialogue.r00.md", hash: "sha256:f24c049614c1e6614213d334ce0c3001c06f62fafd0f33778de289cd6bcddc40"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
  B05: environment
  B06: environment
  B07: chapter_integrator
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C009 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C009.r01.md 的 CON-F01..F10 与 director 裁决）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| F01 | “八年前”→“九年前”；“一年前”→“一年多前” | L68/L72 |
| F02 | “波士顿的清晨”→“波士顿的傍晚”（21:00 GMT=EDT 17:00） | L82 |
| F03 | 夜枭段改写：病毒最后阶段=能量泄放（W04 v2 一致）；证据传播归投影方；“清空服务器”改为意图表述 | L92 |
| F04 | 艾玛段纯外部观察；日内瓦内部画面改为投影监控画面+投影字幕 | L82-84/L88-90 |
| F05 | 补“三百八十公里” | L66 |
| F06 | “一亿年”改哈珀自述（序章原话归属） | L54 |
| F07 | 夜枭指令经基地广播进入哈珀知识源 | L44-46 |
| F08 | 作证所举盘=新录数据盘；补检修口备份焚毁；packet“备份同步上线”偏离登记 | L78/L80 |
| F09 | “第三次”→“再一次” | L18 |
| F10 | 艾玛不再使用“哈珀”姓氏（正文规避；outline 人物命名待修订） | L82 |
| W | “十八年来”→“二十年来”；“月面望远镜”→“对准月面的公共望远镜频道” | L30/L66 |

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C009/character.r00.md | sha256:ebdd2f12… | accepted |
| dialogue | work/V01-S01-C009/dialogue.r00.md | sha256:f24c0496… | accepted |
| environment | work/V01-S01-C009/environment.r00.md | sha256:8a33a0b8… | accepted |

## 候选状态变化（沿用 r00 清单 + continuity 提案）

- 伏笔：HK-004/HK-008/HK-009 paid；HK-010 opened；MY-001 closed；MY-004 resolved_side_evidence（归因式，C010 不得升级定论）；MY-006 advanced；BL-002/BL-003 反转落定；BL-001 破产；BL-004 赎罪；EP-02 落地；CE001 closed。
- 物件：obj-disk3（新录数据盘，哈珀持）；obj-faceless 定格；obj-headlamp；380km 裂谷；C007 副本①（检修口）随基地自毁销毁；副本②（玩具）状态留白；副本③（门多萨）保持。
- 时间锚点：2057-09-17 同夜（21:00 GMT→深夜）。

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：continuity_editor 复审（r02）
