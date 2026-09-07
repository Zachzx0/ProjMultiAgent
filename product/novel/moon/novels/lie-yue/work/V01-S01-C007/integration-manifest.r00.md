---
schema_version: 2
manifest_id: "INT-V01-S01-C007-r00"
chapter_id: "V01-S01-C007"
packet_id: "PKT-V01-S01-C007-v001"
packet_hash: "sha256:6cfbf752dd50c524bda7a556160b3a34c5b76c66695e25c1cb2429dc64d39990"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C007/integrated.r00.md"
integrated_hash: "sha256:1f781a3377c126eb1f7848c395ac36ebc5ca7f988a215cf386e70ed0c1b7eb91"
source_artifacts:
  environment: {path: "work/V01-S01-C007/environment.r00.md", hash: "sha256:6443ce496c6ce9f0f511127bb7518b8b95caa8997202b735f7047c62fa9e05dc"}
  character: {path: "work/V01-S01-C007/character.r00.md", hash: "sha256:06ac5b4ffd4931dde6286a0ca302e7a66d48729de1fac2e3e74dca91c6b8a9da"}
  dialogue: {path: "work/V01-S01-C007/dialogue.r00.md", hash: "sha256:bb6643df8b5e24d9c7e64e23768eadefcc8f441dc8b0d113afd062ded8f13289"}
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
  B05: environment
  B06: chapter_integrator
  B07: environment
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C007 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C007/character.r00.md | sha256:6cfbf752… | sha256:06ac5b4f… | accepted |
| dialogue | work/V01-S01-C007/dialogue.r00.md | sha256:6cfbf752… | sha256:bb6643df… | accepted |
| environment | work/V01-S01-C007/environment.r00.md | sha256:6cfbf752… | sha256:6443ce49… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 兰利参数汇报 | environment + character | 补四年“月亮档案”细节 |
| B02 | 双轨应对立项 | dialogue(D01/D02) + character | 补老分析员警告 |
| B03 | 镜厅涂鸦发现 | environment | 补颜料不在登记册、报告措辞 |
| B04 | 安保主管汇报被解职 | dialogue(D03/D04) + character | 补清洁组铲颜料、电梯离别 |
| B05 | 内部清洗 | environment | 原样并入 |
| B06 | 哈珀复制私盘三份 | dialogue(D05) + character | 补玩具细节、日志最后三行、述职恐惧 |
| B07 | 包裹抵达 | environment | 原样并入 |
| B08 | 门多萨拆包与钩子 | environment + character | 补施工日志节选、保险柜收尾 |

## 候选状态变化

- 人物：门多萨（专案组+匿名硬盘持有者，未上报）；安保主管（被解职，一次性）；哈珀（私盘三份离手，登返程飞船——述职线留 C008/C009）；补给船勤务员（一次性转递者，不知内情）。
- 知识：门多萨获知参数与建模图+日志节选；哈珀确认被召回即被怀疑。
- 位置：兰利→日内瓦→月背→兰利。
- 物件：obj-brief 参数简报；obj-graffiti 涂鸦（“月亮之血”第二次）；obj-drive 匿名硬盘（含建模图+日志节选）。
- 伏笔：HK-008 开启（窗口 C009）；MY-003 深化（参数破解=tested）；BL-001 反转加速。

## 丢弃、变形与冲突

- 无丢弃；在授权节拍内扩写。
- 未解决冲突：无。
- 下一动作：continuity_editor
