---
schema_version: 2
manifest_id: "INT-V01-S01-C002-r01"
chapter_id: "V01-S01-C002"
packet_id: "PKT-V01-S01-C002-v001"
packet_hash: "sha256:7e4d4a96ad9d141217f2f0d9f16e680252cf504523459ad6009b6c868110bc8c"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C002/integrated.r01.md"
integrated_hash: "sha256:b13096be3e00b5277643e1f7d4a8c859ac9111b6ded1ea3e9f10dc6ab036f95a"
source_artifacts:
  environment: {path: "work/V01-S01-C002/environment.r00.md", hash: "sha256:5fcecf01cbe0415ec5260979b1fa617d25bb559de057100b2c0e5e230f11e18a"}
  character: {path: "work/V01-S01-C002/character.r00.md", hash: "sha256:d39702c1832c2816e70839636ed3c753b81d8f0b2d16108314647baa456d7753"}
  dialogue: {path: "work/V01-S01-C002/dialogue.r00.md", hash: "sha256:50a78acc38612ab9f2667bd162dccf7775871ec9f5a7095de51896a1db594602"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
  B05: environment
  B06: chapter_integrator
  B07: environment
  B08: environment
  B09: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C002 章节整合清单（r01）

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C002/character.r00.md | sha256:7e4d4a96… | sha256:d39702c1… | accepted |
| dialogue | work/V01-S01-C002/dialogue.r00.md | sha256:7e4d4a96… | sha256:50a78acc… | accepted |
| environment | work/V01-S01-C002/environment.r00.md | sha256:7e4d4a96… | sha256:5fcecf01… | accepted |

## 返修轮 r01 变更（依据 continuity/V01-S01-C002.r01.md 的 CON-F01/F02/F03 与 CON-W01 裁决）

- CON-F01（major）：2037 股权交割段补“两份副本的校验值……被同时改动了一位……那是第一枚种子”（落实 W04/R01-F09“潜伏二十年”锚点）。
- CON-F02（minor）：“下午的阳光”→“正午的阳光”。
- CON-F03（minor）：北京收信段前补「＊ ＊ ＊」；「## 年份·地点」标题制作为显式切换惯例（已在大纲连续性种子固化）。
- CON-W01（warning）：两处回溯冷钩子旁白（“还剩十九年”“跟了他十几年”）按 director 裁决保留，列为 craft 层关注点。

## 节拍来源映射（同 r00）

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 2035 危机与路演 | environment | 原样并入 |
| B02 | 周继元质疑 | dialogue(D01) + character | 原样并入 |
| B03 | 2037 签约与离场 | environment + character | 补玉衡首次出氦-3回忆、记者追问 |
| B04 | 同事劝阻+电话 | dialogue(D03/D03b/D05) + character | 补“以后就没有以后了吗” |
| B05 | 2038 档案室 | environment + character | 补祖父照片 |
| B06 | 上报被压 | dialogue(D04) + character | 补“战略交换”内心段 |
| B07 | 归档与种子 | environment | r01 补“那是第二枚种子。距离发芽，还剩十九年。” |
| B08 | 匿名邮件 | environment | 补邮件头经月背中继节点 |
| B09 | 描摹符号与收束 | environment + character | 补记录本时间桥 |

## 候选状态变化（同 r00，增补 D-01）

- 人物：新增一次性辅 POV 美方商务部官员；周继元获知 13.7 条与八角符号（不识其意）。
- 知识：官员获知“上面已评估”；周继元获知救援是设计好的。
- 位置：北京 2035-11 → 文昌 2037-05 → 华盛顿 2038-09 → 北京 2038 夜。
- 物件：obj-contract 签署；obj-yuheng-transfer（2037 股权交割电子文件，校验值被同步改动）；obj-ustreaty 数字件第二枚种子；obj-mail；obj-notebook 末页=清单+符号描摹。
- 世界规则（D-01 提案）：2037 玉衡股权交割电子文件校验值被同步改动一位（第一枚种子，执行者不揭示）+2038 数字件第二枚种子——作为 W04“2037 年起植入”的正文锚点，proposed 状态。
- 伏笔：HK-003 开启；MY-001 铺垫；BL-001 种子；师徒托付建立；病毒种子线 planted ×2（兑现窗口 C008）。

## 丢弃、变形与冲突

- 无丢弃；r01 变更如上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity r02 已 pass，target_hash=sha256:b13096be…）
