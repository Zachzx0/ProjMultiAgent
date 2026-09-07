---
schema_version: 2
manifest_id: "INT-V01-S01-C003-r00"
chapter_id: "V01-S01-C003"
packet_id: "PKT-V01-S01-C003-v001"
packet_hash: "sha256:5ab0c743500479644aa3a4b376a07fdc4af9922bf6eefa9e7e3ee3cf180c15b6"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C003/integrated.r01.md"
integrated_hash: "sha256:39e30a2b6ab21dc12482ca20f1c17b64971af398bc02994533b509083d5e8159"
source_artifacts:
  environment: {path: "work/V01-S01-C003/environment.r00.md", hash: "sha256:778fb037b690d4c67ed174cd7f467af9f62244fdd82ecbe75ca7f1b4eef028d6"}
  character: {path: "work/V01-S01-C003/character.r00.md", hash: "sha256:a0b6a5b98d5d441d4c0b4d3985d1aff8d9aead707a1a9e89551eaefefb8a2f57"}
  dialogue: {path: "work/V01-S01-C003/dialogue.r00.md", hash: "sha256:6ed4febce8b1d2189e2e1a0223491ca0f1760e50221fbf320d72fe103c452033"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
  B05: chapter_integrator
  B06: environment
  B07: environment
  B08: environment
  B09: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C003 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C003/character.r00.md | sha256:5ab0c743… | sha256:a0b6a5b9… | accepted |
| dialogue | work/V01-S01-C003/dialogue.r00.md | sha256:5ab0c743… | sha256:6ed4febc… | accepted |
| environment | work/V01-S01-C003/environment.r00.md | sha256:5ab0c743… | sha256:778fb037… | accepted |

## 返修轮 r01 变更（依据 continuity/V01-S01-C003.r01.md 的 CON-F01/F02/F03/F04/F05）

- CON-F01（blocker）：删“想起一份从未见过的邮件截图”→改为“完全陌生，却又莫名地不安”（知识越权修复；读者侧 HK-003 同源识别由水印描写与 C002 落款逐字同构承担）。
- CON-F02（warning）：湖底会客室改“无窗+模拟日光灯带+臭氧味”（修正 90 米深处夕阳/汽笛物理不可信；**packet 偏离登记**：SC02 原定落地窗/湖景，经 continuity 授权修改为无窗）。
- CON-F04（warning）：“据后来的报道”转述标记。
- CON-F05（warning）：「## 2042 年 10 月·日内瓦」小节头补入。
- CON-F03：本清单为补建文件（r01 集成记录与返修记录⑤所指 manifest）。
- 记录遗漏补登记：电梯“下行九十米→（离开时）上行”为 r00 隐性错误修正，未列入返修记录①–⑤。

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01/B02 | 表决厅作证 | environment + dialogue(D01) | 补洛朗递附件、经费来源追问 |
| B03 | 表决通过与走廊 | environment | 补猎头电话回忆 |
| B04/B05 | 日内瓦任命与把柄 | dialogue(D02/D03) + character | r01 改无窗会客室 |
| B06 | 暗网泄露 | environment | r01 补“据后来的报道” |
| B07/B08 | 街头抗议与声明 | environment | 补抗议者细节与声明起草 |
| B09 | 纸质信 | environment + character | 补安保核查与凌晨湖景 |

## 候选状态变化

- 人物：char-vondel 旋转门完成，被“附件+指纹+信”三重绑定；一次性角色：洛朗（猎头/递件人）、巴黎研究生与其同学（抗议者）、美方?（无——本章为欧盟线）。
- 知识：冯·德伦确认把柄存在（不知子宫工程真相）；公众信念动摇。
- 位置：布鲁塞尔 2042-04 → 日内瓦 2042-07 → 布鲁塞尔 2042-10 → 日内瓦 2042-10 夜。
- 物件：obj-vote（法案通过）；obj-leak（设计图+八角水印）；obj-letter（“子宫已经记住了你的指纹”）；obj-statement（集团声明初稿=冯所改）。
- 伏笔：HK-003 读者侧兑现（pending C002 批准——C002 已批准后即可 paid）；HK-004 开启（兑现窗口 C009）；MY-001 深化；BL-002 种子（“不明黑客组织”官方叙事）。

## 丢弃、变形与冲突

- 无丢弃；r01 变更与偏离见上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity r02 唯一遗留项 CON-F03=本清单，已闭合）
