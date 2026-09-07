---
schema_version: 2
manifest_id: "INT-V01-S01-C002-r00"
chapter_id: "V01-S01-C002"
packet_id: "PKT-V01-S01-C002-v001"
packet_hash: "sha256:7e4d4a96ad9d141217f2f0d9f16e680252cf504523459ad6009b6c868110bc8c"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C002/integrated.r00.md"
integrated_hash: "sha256:0639670658d75b70dd8e229c04c935339ed49c4da23fcd84ca8238c07f5ee579"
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

# V01-S01-C002 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C002/character.r00.md | sha256:7e4d4a96… | sha256:d39702c1… | accepted |
| dialogue | work/V01-S01-C002/dialogue.r00.md | sha256:7e4d4a96… | sha256:50a78acc… | accepted |
| environment | work/V01-S01-C002/environment.r00.md | sha256:7e4d4a96… | sha256:5fcecf01… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 2035 危机与路演（首段） | environment | 原样并入，扩写玉衡四成产能细节 |
| B02 | 周继元质疑（对话段） | dialogue(D01) + character | 原样并入，扩写“过了这村没这店” |
| B03 | 2037 签约与离场（两段） | environment + character | 补玉衡首次出氦-3回忆；补记者追问 |
| B04 | 同事劝阻+电话 | dialogue(D03/D03b/D05) + character | 补“以后就没有以后了吗”一句 |
| B05 | 2038 档案室（两段） | environment + character | 补祖父照片细节 |
| B06 | 上报被压 | dialogue(D04) + character | 原样并入，补“战略交换”内心段 |
| B07 | 归档与校验码 | environment | 原样并入，补“距离发芽还有十九年” |
| B08 | 匿名邮件 | environment | 补邮件头经月背中继节点细节 |
| B09 | 描摹符号与收束 | environment + character | 补记录本时间桥（“跟了他十几年”） |

## 候选状态变化

- 人物：新增一次性辅 POV 美方商务部官员（未命名，本册不再登场）；周继元获知 13.7 条与八角符号（但不识其意）；
- 知识：官员获知“上面已评估”（战略交换）；周继元获知救援是设计好的；
- 位置：北京 2035-11 → 文昌 2037-05 → 华盛顿 2038-09 → 北京 2038 夜；
- 物件：obj-contract（玉衡协议）签署；obj-ustreaty 数字件被植入校验码（W04 种子）；obj-mail 出现；周继元记录本（obj-notebook）末页=技术转让清单+八角符号描摹；
- 世界规则：集团广告语“让月亮成为所有人的月亮”与 C001 教派投影“月亮属于所有人”构成镜像呼应（意象，非规则）；
- 伏笔：HK-003 开启（八角符号/匿名邮件）；MY-001 铺垫；BL-001 官方叙事（集团=救星）种子；char-zho/char-shen 师徒托付建立。

## 丢弃、变形与冲突

- 丢弃或变形内容及原因：无丢弃；在授权节拍内扩写（字数下限要求）。
- 未解决冲突：无。
- 新增事实均已在对应层文件登记；全部位于任务包允许清单或由大纲/W04 推演。
- 下一动作：continuity_editor
