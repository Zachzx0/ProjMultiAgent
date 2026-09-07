---
schema_version: 2
manifest_id: "INT-V01-S01-C008-r00"
chapter_id: "V01-S01-C008"
packet_id: "PKT-V01-S01-C008-v001"
packet_hash: "sha256:TBD"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C008/integrated.r00.md"
integrated_hash: "sha256:eba381cd484e549d2c75e632cd05829b65a539978dea6c055ae5353b4ac8b873"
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

# V01-S01-C008 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C008/character.r00.md | sha256:31d4ddef… | accepted |
| dialogue | work/V01-S01-C008/dialogue.r00.md | sha256:fd825ecb… | accepted |
| environment | work/V01-S01-C008/environment.r00.md | sha256:029606ab… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 兰利卫星击毁与倒计时 | environment + character | 补“赫尔墨斯-7”与演示视频、截获客户通话 |
| B02 | 报告被挡回 | dialogue(D01) + character | 原样并入 |
| B03 | 北京电台预警 | dialogue(D02) + environment | 补一年守候细节与22:17 |
| B04 | 热线共线 | dialogue(D03) + character | 补47秒对话与“他们救的是月亮” |
| B05 | 莫斯科轨道偏移 | dialogue(D04) + environment | 补军官十八年经历与手指离开按钮 |
| B06 | 中美系统失效 | environment | 补飞行员频道声音 |
| B07 | 全球屏幕接管 | dialogue + environment | 原样并入 |
| B08 | 倒计时归零与月亮裂缝 | environment + character | 补值班室哭笑与裂缝延长 |

## 候选状态变化

- 人物：门多萨（死里逃生+惊骇）；沈砺（共线）；俄方军官（一次性）；哈珀（隐忍，记下充能异常读数，空离线盘在身）。
- 知识：三线从互盲到共线；哈珀确认充能超速（为 C009 作证蓄力）。
- 位置：兰利/北京/莫斯科/月背同夜并行。
- 物件：obj-sit 态势屏；obj-radio2 响起；obj-panel 坐标改写；obj-mooncam 裂缝；哈珀空离线盘。
- 伏笔：HK-007 兑现（paid）；HK-009 开启（窗口 C009）；W04 二十年锚点兑现；HK-008 张力保持。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写。
- 未解决冲突：无。
- 下一动作：continuity_editor
