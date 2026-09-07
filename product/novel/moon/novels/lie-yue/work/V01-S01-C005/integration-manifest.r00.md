---
schema_version: 2
manifest_id: "INT-V01-S01-C005-r00"
chapter_id: "V01-S01-C005"
packet_id: "PKT-V01-S01-C005-v001"
packet_hash: "sha256:c20f162066b26703b7d390a3a4d16400e50f9193e8d5da8ad04fd3a3e0082fa3"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C005/integrated.r00.md"
integrated_hash: "sha256:01c093f44540c9a456f224a0d3c3c2c6f0b9b981c8725b6116e7659eede2c2ad"
source_artifacts:
  environment: {path: "work/V01-S01-C005/environment.r00.md", hash: "sha256:c26ea58b3aadf25e57f0cfb3d78d35854b5a32556218bed1213e328ba8ffe214"}
  character: {path: "work/V01-S01-C005/character.r00.md", hash: "sha256:3d59e304b8c09627f564d366564bc707aa198e2b7d4c587441408643473cb18"}
  dialogue: {path: "work/V01-S01-C005/dialogue.r00.md", hash: "sha256:19f55dbc23d00a3358f7c8f3d6f8fbcea5d5978ef4c65c2aebf95670a3c17b1b"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: environment
  B05: chapter_integrator
  B06: environment
  B07: chapter_integrator
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C005 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C005/character.r00.md | sha256:c20f1620… | sha256:3d59e304… | accepted |
| dialogue | work/V01-S01-C005/dialogue.r00.md | sha256:c20f1620… | sha256:19f55dbc… | accepted |
| environment | work/V01-S01-C005/environment.r00.md | sha256:c20f1620… | sha256:c26ea58b… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 兰利凌晨发现上传 | environment | 补白鲸论坛与断网终端 |
| B02 | 录音三档套餐+问答 | dialogue(D01) + character | 补声纹比对（无面人合成音纹）、“确定性”话术 |
| B03 | 拉莫斯最后一天 | environment + dialogue(D03) | 补威胁纸条/死鸟/U盘与“把它带到峰会上” |
| B04 | 电梯死亡与录像缺失 | environment | 不写手法；补妻子阳台细节 |
| B05 | 官方定性与同事议论 | dialogue(D04) + character | 补同事对话 |
| B06 | 卷宗与同构发现 | environment + character | 补新闻周期、同源录音发现 |
| B07 | 简报被按回 | dialogue(D02) + character | 补简报开头与命名 |
| B08 | 无发件人消息 | environment + character | 补安全日志核查与窗边对视 |

## 候选状态变化

- 人物：门多萨越界调查（简报底稿留存）；拉莫斯死亡（死因不明，录像缺 30 秒）；一次性同事/上级。
- 知识：门多萨确认商品化证据+密钥族同构+“同一段录音同时给了部长和全世界”。
- 位置：兰利 2052-11 上旬→南岛 2052-11 中旬→兰利 2052-11 下旬。
- 物件：obj-audio（泄露录音，白鲸匿名上传）；obj-dossier（拉莫斯卷宗）；obj-meta（同构证据）；obj-msg（无发件人消息）；拉莫斯 U 盘（与教派通信载体）。
- 世界规则：录音以“产品线/资产”代称，无“达摩克利斯”字样；密钥族=W08 八角月轮密钥族（与 2049 望舒号信号同构）。
- 伏笔：HK-006 开启（兑现窗口 C007）；MY-004 开启（拉莫斯之死）；MY-003 深化；BL-002 深化。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写。
- 未解决冲突：无。
- 下一动作：continuity_editor
