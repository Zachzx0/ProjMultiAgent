---
schema_version: 2
manifest_id: "INT-V01-S01-C001-r01"
chapter_id: "V01-S01-C001"
packet_id: "PKT-V01-S01-C001-v001"
packet_hash: "sha256:a1e2b1966ffecf65787dea151e7d821b19f0595efb2df6d3b9a5abb89e78c813"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C001/integrated.r01.md"
integrated_hash: "sha256:30066956e79d61232833dd58fa6365c3ecfbbd9002a05b676ff1f74abfa467d5"
source_artifacts:
  environment: {path: "work/V01-S01-C001/environment.r00.md", hash: "sha256:570930e92d66e837c63ab7e28bd885d03abfd8960a5e2ea5cbef323e37665059"}
  character: {path: "work/V01-S01-C001/character.r00.md", hash: "sha256:d5dbafa16501c94eeaa56818e7c742a140982c23a00287aa2a2a2910d7c6f1ee"}
  dialogue: {path: "work/V01-S01-C001/dialogue.r00.md", hash: "sha256:7dfa2aa90c24235cd52a621294dc2df902e7650054486960e84881e63ebb3168"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: dialogue
  B04: chapter_integrator
  B05: environment
  B06: environment
  B07: chapter_integrator
  B08: chapter_integrator
  B09: environment
  B10: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C001 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C001.r01.md 的 CON-F01..F06）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| CON-F01 | “二十六个小时/二十四小时静默”→“四十多个小时” | L70/L88/L116 |
| CON-F02 | 主屏闪点 21:12→21:44（三分钟至 21:47） | L76 |
| CON-F03 | 删“自称要阻止太空武器化的组织”→改“只出没于暗网的幽灵” | L84 |
| CON-F04 | “钻机的影子”→“月面车的影子” | L16 |
| CON-F05 | 打码句改为科尔特翻看回放的可观察发现 | L86 |
| CON-F06 | 补时钟锚点“营地按北京时间走，比休斯顿早十三个小时” | L96 |

- packet 偏离登记：packet 开场锚「断链后 12 小时」与「NASA 已 24 小时未收数据」互斥；正文按 03-12 断链正史统一为“四十多个小时”，如需可后续出 packet v002（不影响本稿冻结）。

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C001/character.r00.md | sha256:d5dbafa1… | accepted |
| dialogue | work/V01-S01-C001/dialogue.r00.md | sha256:7dfa2aa9… | accepted |
| environment | work/V01-S01-C001/environment.r00.md | sha256:570930e9… | accepted |

## 候选状态变化（沿用 r00 清单 + 连续性提案）

- 人物：新增 char-cort（本·科尔特，43 岁，NASA 调度员，女儿 8 岁，私存坐标截图）。
- 知识：佐藤目睹哈珀上传建模图；哈珀确认坐标撞合+“最后查询时间三小时前”。
- 物件：obj-disk（哈珀持有，含 30 位坐标后缀与异常查询记录）。
- 伏笔：HK-001 paid（断链包装闭环）；HK-002 开启；MY-002 登场；BL-002 官方定性建立；BL-004 首个读者侧反证；CE001 行为证据更新；W08 首次公开验证章=C001。

## 丢弃、变形与冲突

- 无丢弃；r01 变更见上表。
- 未解决冲突：无。
- 下一动作：continuity_editor 复审（r02）
