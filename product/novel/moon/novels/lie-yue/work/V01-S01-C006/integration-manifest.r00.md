---
schema_version: 2
manifest_id: "INT-V01-S01-C006-r00"
chapter_id: "V01-S01-C006"
packet_id: "PKT-V01-S01-C006-v001"
packet_hash: "sha256:52b756a0a35d3a3e81cfb94e1d04e94ba4e13ce3aef109a156f53c499aab3b5c"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C006/integrated.r00.md"
integrated_hash: "sha256:0746a414fe231f9ca5643d9d43a048b96fae13a55fb2d7072b5e835465e1463b"
source_artifacts:
  environment: {path: "work/V01-S01-C006/environment.r00.md", hash: "sha256:5b5f438c02fdd746242d38f279e470e57aa6397e7d1f02fe5dab64b9abb0b289"}
  character: {path: "work/V01-S01-C006/character.r00.md", hash: "sha256:ade03fb391d8f9093786c6e245e42c86b5f09c9a562eb00043c30088c805366b"}
  dialogue: {path: "work/V01-S01-C006/dialogue.r00.md", hash: "sha256:cdd371728801a117ea731222691979b2c4c2fdc0d8762e992aee111d05860f8a"}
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

# V01-S01-C006 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C006/character.r00.md | sha256:52b756a0… | sha256:ade03fb3… | accepted |
| dialogue | work/V01-S01-C006/dialogue.r00.md | sha256:52b756a0… | sha256:cdd37172… | accepted |
| environment | work/V01-S01-C006/environment.r00.md | sha256:52b756a0… | sha256:5b5f438c… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 台账缺口发现 | environment | 补“一分钱尾差”发现路径与“沈石头”绰号 |
| B02 | 天津港核查与 7% 估算 | environment | 补封签号更正细节（更正日=何远当值日） |
| B03 | 何远定时邮件+妻子电话 | dialogue(D02) + character | 补“别信通报上的任何一个字” |
| B04 | 三起死亡通报 | environment | 补林晚质检备注与赵大鹏未发短信 |
| B05 | 三线索并表+周继元来电与拜访 | dialogue(D04) + character | 补红线图、望舒号模型、记录本复印件 |
| B06 | 电台宣言+六国定性 | dialogue(D03) + environment | 补前导音与望舒号信号节奏一致、茶水间议论 |
| B07 | 徽章箭头 | environment | 补八枚徽章与月光路标 |
| B08 | 消防箱电台+凌晨试音 | environment | 补“今晚”胶带与凌晨 3 点单音（节奏=望舒号脉冲） |

## 候选状态变化

- 人物：沈砺（国安部调查员，三线索焊接）；何远/林晚/赵大鹏死亡（通报口径+疑点）；周继元（“把灯一盏盏打开”）。
- 知识：沈砺获知缺口=聚变堆年耗级、封签更正、宣言与六国定性；教派试音确认信道。
- 位置：北京 2055-04→天津→北京 05/06。
- 物件：obj-ledger 台账；obj-mail2 何远邮件；obj-badges 八枚徽章；obj-radio2 仅接收电台（沈砺持有）。
- 伏笔：HK-007 开启（窗口 C008：电台先于全球广播收到预警——C008 任务包将兑现）；MY-002 深化；BL-002 深化（六国定性）；char-he 遗志线。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写。
- 未解决冲突：无。
- 下一动作：continuity_editor
