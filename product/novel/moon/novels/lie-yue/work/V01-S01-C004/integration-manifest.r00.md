---
schema_version: 2
manifest_id: "INT-V01-S01-C004-r00"
chapter_id: "V01-S01-C004"
packet_id: "PKT-V01-S01-C004-v001"
packet_hash: "sha256:ef597097d8278df9cb289b7297895cc6cf778ba976be498a407626bcfc1477a5"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C004/integrated.r00.md"
integrated_hash: "sha256:4755cf3c16bcf6692c5dc0900b77edc5fe7a321406ca4638504b6a557372dfcf"
source_artifacts:
  environment: {path: "work/V01-S01-C004/environment.r00.md", hash: "sha256:25229089cb9abeb1468ea6bd2af340b5420a96c05a5daa996869026bcb8b93c4"}
  character: {path: "work/V01-S01-C004/character.r00.md", hash: "sha256:3f2ff63b8b8102102af599e3bbcdf8b880db0dc273410668b93a88d8b1a1bc88"}
  dialogue: {path: "work/V01-S01-C004/dialogue.r00.md", hash: "sha256:6eb362dedfced406bc6ffe5ea545b362bd76c11157237bf208453ae23953ebf0"}
prose_owners:
  B01: environment
  B02: environment
  B03: chapter_integrator
  B04: environment
  B05: environment
  B06: chapter_integrator
  B07: chapter_integrator
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C004 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C004/character.r00.md | sha256:ef597097… | sha256:3f2ff63b… | accepted |
| dialogue | work/V01-S01-C004/dialogue.r00.md | sha256:ef597097… | sha256:6eb362de… | accepted |
| environment | work/V01-S01-C004/environment.r00.md | sha256:ef597097… | sha256:25229089… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 2049-08 测控大厅失联 | environment | 补“望舒”命名典故（周继元命名会）与老赵 |
| B02 | 异常信号回放 | environment | 补“三十八万公里外敲门”意象 |
| B03 | 上报与首次会议 | dialogue(D01) + character | 补电磁专家质疑与沈砺反驳 |
| B04 | 基地蒙太奇（2048-2050） | environment | 补材料标牌差额细节 |
| B05 | 长杆吊装+施工日志 | environment + dialogue(D05) | 补日志后续条目（第三/七/十二根、核心区低鸣） |
| B06 | 调查叫停 | dialogue(D02) + character | 补组长散会时的话与沈砺回击；周继元会场发言被无视 |
| B07 | 周继元退休+记录本交接 | dialogue(D03) + character | 补离京前夜纸箱交接（记录本符号与信号图形一致） |
| B08 | 徽章+纸条+收束 | environment + character | 补徽章与信号叠比、三分备份 |

## 候选状态变化

- 人物：新增一次性角色 老赵（值班员）；沈砺获知人工信号、叫停、徽章纸条，转入自行调查；周继元退休（公开抗议→官方口径“个人原因离职”）；佐藤 2050-12 调离核心区返地；哈珀持续记录施工日志。
- 知识：沈砺确认记录本符号=信号图形（但仍不知教派）；哈珀确认吊装物异常但选择记录而非上报。
- 位置：北京（2049）↔月背基地（2048-2052 蒙太奇）；佐藤返地。
- 物件：obj-rod ×N 吊装；obj-log 施工日志（含“直径与申报用途不符”）；obj-badge+纸条由沈砺持有（锁入纸箱）；记录本（含八角符号描摹）由周继元交沈砺。
- 世界规则：地理修正——望舒号巡视区由任务包“月背静海边缘”改为“南极-艾特肯盆地边缘”（静海位于月球正面，integrator 按 RC-001 地理事实修正，packet 内旧表述记为 superseded）。
- 伏笔：HK-005 开启；MY-003 开启（科学城表象）；MY-005 铺垫（无姓名技术员未登场——本稿未写入，保持不揭示）；HK-002 张力呼应；char-sato 返地（C009 作证线）；char-harper 日志线（C007/C009）。

## 丢弃、变形与冲突

- 丢弃或变形内容及原因：任务包“月背静海边缘”→“南极-艾特肯盆地边缘”（地理事实修正，见上）。
- 未解决冲突：无。
- 下一动作：continuity_editor
