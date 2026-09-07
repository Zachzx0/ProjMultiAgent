---
schema_version: 2
manifest_id: "INT-V01-S01-C004-r01"
chapter_id: "V01-S01-C004"
packet_id: "PKT-V01-S01-C004-v001"
packet_hash: "sha256:ef597097d8278df9cb289b7297895cc6cf778ba976be498a407626bcfc1477a5"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C004/integrated.r01.md"
integrated_hash: "sha256:85b04ee3cfe00fc311d8f6fc4123a2d676da4ebd741eb412c6141a091eb6d4f0"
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

# V01-S01-C004 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C004.r01.md 的 CON-F01..F06）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| CON-F01 | 基地线首段「2048 年 3 月」→「2048 年 10 月」；“往回退十个月”；“两年后”→“十七个月后” | L48/L50/L58 |
| CON-F02 | 9 月段只叙第二/三次会 | L74 |
| CON-F04 | “记录本的夹层”→“夹进记录本里” | L130 |
| CON-F05 | 集成记录补充已解决冲突（静海→SPA） | 集成记录 |
| CON-F03 | 蒙太奇日志前跳按 director 裁决保留（C002 CON-W01 先例） | L70 |
| CON-F06 | 双名登记写入 canon/world.md；outline W02 同步“保密代号/公开表象名” | canon/world.md、outline.md |

## 复审后措辞修正（依据 continuity/V01-S01-C004.r02.md 的唯一 warning 与改句建议）

- r02 唯一 warning：L50 “往回退七个月”算术失准（2049-08 回退 7 个月=2049-01，与 2048-10 不符）。已按 r02 报告给出的改句建议应用：「同一片星空下，时间往回退十个月——退到熔岩管刚刚被集团命名的时候。」此句为 r02 报告 L28 引用的原句，故 r02 的 pass 判定对修正后文本仍成立（修正文本即 r02 所验收的方向）。

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C004/character.r00.md | sha256:3f2ff63b… | accepted |
| dialogue | work/V01-S01-C004/dialogue.r00.md | sha256:6eb362de… | accepted |
| environment | work/V01-S01-C004/environment.r00.md | sha256:25229089… | accepted |

## 候选状态变化（沿用 r00 清单）

- 人物：沈砺（档案封存→自行调查+三备份）；周继元（退休，记录本交沈砺）；哈珀（施工日志成习惯）；佐藤（2050-12 返地）；一次性：老赵、年轻记者、电磁专家。
- 物件：obj-badge、obj-notebook（→沈砺）、obj-log、obj-rod×N。
- 伏笔：HK-005 开启；MY-003 开启；BL-001 种子；char-sato 作证线。
- 已解决冲突：静海→南极-艾特肯盆地（地理修正，见 manifest r00）；时间线冲突（F01）。

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity 链 r01 revise→r02 pass 已闭合）
