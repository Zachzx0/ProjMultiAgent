---
schema_version: 2
manifest_id: "INT-V01-S01-C009-r00"
chapter_id: "V01-S01-C009"
packet_id: "PKT-V01-S01-C009-v001"
packet_hash: "sha256:a4998f2fc277b445f1ae7366f005fad2054c18e2503722460c3ea0d13dbd984d"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C009/integrated.r00.md"
integrated_hash: "sha256:71851d961b39a3d5b2a79f16e819ecbb9aebee253cdcbe92650429a85c8f31cb"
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

# V01-S01-C009 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C009/character.r00.md | sha256:ebdd2f12… | accepted |
| dialogue | work/V01-S01-C009/dialogue.r00.md | sha256:f24c0496… | accepted |
| environment | work/V01-S01-C009/environment.r00.md | sha256:8a33a0b8… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 基地共振与九年回望 | environment + character | 补哈珀九年心理与空盘 |
| B02 | 无面人声明 | dialogue(D01) + character | 原样并入 |
| B03 | 全球投影揭露 | dialogue(D02) + environment | 补拉莫斯案/三工程师名/指挥中心静默 |
| B04 | 夜枭与病毒最终阶段 | dialogue(D04) + environment | 原样并入 |
| B05 | 基地自毁与裂谷 | environment | 补撤离人群、哈珀抢录数据、广场仰望 |
| B06 | 哈珀作证 | dialogue(D03) + environment | 补艾玛观看段落（玩具呼应 C007） |
| B07 | 无面人定格 | environment | 补“连自己的脸都控制不了” |
| B08 | 头灯与返程 | environment | 补撤离舱看地球、头灯节奏“读不懂的密码” |

## 候选状态变化

- 人物：哈珀（赎罪完成，持新录数据盘返程）；无面人（定格）；牧羊人（投影主持，信号中断）；艾玛（理解真相）；门多萨/沈砺（远景见证）。
- 知识：全世界获知黑幕（协议/录音/指纹/拉莫斯案/三工程师）；哈珀确认“不是充能事故”。
- 位置：月背基地→全球→撤离舱→月轨。
- 物件：obj-projection；obj-disk3（哈珀新录数据）；obj-faceless 定格；obj-headlamp；月表 380km 裂谷+玻璃化血痕。
- 伏笔：HK-008 兑现（赎罪者=哈珀）；HK-004 兑现（冯·德伦指纹绑定证据）；HK-010 开启；W04 第二阶段兑现；MY-004 收束（投影档案侧证）；BL-002/BL-003 反转；EP-02 碎月落地。
- 新增留白（不解释）：涂鸦机制、头灯身份、哈珀→门多萨地址渠道（C007 CON-F03 待兑现缺口，本章未涉及）。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写；头灯节奏由“认得（知识越权风险）”改为“读不懂的密码”（哈珀不知望舒号信号，修复预判）。
- 未解决冲突：无。
- 下一动作：continuity_editor
