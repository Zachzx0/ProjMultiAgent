---
schema_version: 2
manifest_id: "INT-V01-S01-C010-r00"
chapter_id: "V01-S01-C010"
packet_id: "PKT-V01-S01-C010-v001"
packet_hash: "sha256:dc4f90bba636bb65f741b0089c2370a344e315d1b4227a52fd168ae7c648e1ad"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C010/integrated.r00.md"
integrated_hash: "sha256:693f145849558e88e9be2d9e9c9911c55b99c186a82937d035b79018eb3fa295"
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

# V01-S01-C010 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C010/character.r00.md | sha256:2112b9d7… | accepted |
| dialogue | work/V01-S01-C010/dialogue.r00.md | sha256:144708da… | accepted |
| environment | work/V01-S01-C010/environment.r00.md | sha256:f936e2bc… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 核心区发现密封箱 | environment | 补林知远背景（12 岁记忆/九人国际队）与取箱两小时 |
| B02 | 开箱与数据盘 | environment | 补盘壳两行字 |
| B03 | 日志转述（双重身份） | dialogue + character | 补开头页/熔岩管初夜/各年条目/总监补记 |
| B04 | 信标间布置 | dialogue(D01) + environment | 补“别关我”与余烬文件 |
| B05 | 信标循环与钥匙提示 | environment | 补密钥=裂谷坐标+周期、不拆箱决议 |
| B06 | 向地球汇报 | dialogue(D02) | 原样并入 |
| B07 | 破译开头句 | dialogue(D03) + environment | 原样并入 |
| B08 | 收束（铭牌/撤离/回望） | environment + character | 补铭牌、撤离时调暗灯、飞船回望 |

## 候选状态变化

- 人物：林知远（守门人，肃穆）；Y（双重身份揭示：人质工程师+月蚀计划最后执行者；日志与信号为遗产）；队员群像。
- 知识：人类获知 Y 的双重身份与月蚀计划执行细节；余烬密码仅开头破译。
- 位置：月背遗址核心区/营地舱/信标间/返程飞船。
- 物件：obj-box、obj-diary、obj-data（余烬文件）、obj-beacon（持续发送）、铭牌。
- 伏笔：HK-010 兑现（头灯=Y 的告别，日志侧证）；HK-011 intentionally_open；MY-005/MY-002 收束；EP-03 余烬落地；BL-002 终态（教派=抵抗者叙事成立）。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写。
- 未解决冲突：无。
- 下一动作：continuity_editor
