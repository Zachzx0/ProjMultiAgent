---
schema_version: 2
manifest_id: "INT-V01-S01-C001-r00"
chapter_id: "V01-S01-C001"
packet_id: "PKT-V01-S01-C001-v001"
packet_hash: "sha256:a1e2b1966ffecf65787dea151e7d821b19f0595efb2df6d3b9a5abb89e78c813"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C001/integrated.r00.md"
integrated_hash: "sha256:b97cdbe59e9ee4f44e884ce21a89f47aff56b951948df3f8954ae1dfd130bdc7"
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

# V01-S01-C001 章节整合清单

## 来源层与哈希

| 工种 | 文件 | 输入哈希（packet） | 输出哈希 | 使用状态 |
| --- | --- | --- | --- | --- |
| character | work/V01-S01-C001/character.r00.md | sha256:a1e2b196… | sha256:d5dbafa1… | accepted |
| dialogue | work/V01-S01-C001/dialogue.r00.md | sha256:a1e2b196… | sha256:7dfa2aa9… | accepted |
| environment | work/V01-S01-C001/environment.r00.md | sha256:a1e2b196… | sha256:570930e9… | accepted |

## 节拍来源映射

| Beat ID | 集成段落/场景 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | 营地回放与删除回波段（首段） | environment + character | 环境层提供白描，人物层提供哈珀心理 |
| B02 | NASA 通报（通话段） | dialogue(D01) + character | 对白片段原样并入，扩写任务日志谎言 |
| B03 | 佐藤质疑（对话段） | dialogue(D02) + character | 结尾按人物层补佐藤「看到建模图」事实（序章在场一致性） |
| B04 | 无面人连线 | dialogue(D03) + character | 原样并入，补咖啡杯裂痕细节 |
| B05 | 休斯顿投影（三段） | environment | 原样并入，补调度员定名「本·科尔特」 |
| B06 | 坐标与定性、平台马赛克 | environment + character | 环境层提供，补热搜与坐标打码细节 |
| B07 | 调度员与主任争执 | dialogue(D05) + character | 原样并入，补个人云盘细节 |
| B08 | 艾玛视频通话 | dialogue(D06) + character | 原样并入，补「在月球上造城市」对话与地球之问 |
| B09 | 私盘与坐标撞合（三段） | environment + character | 环境层提供，补月面服务器排除推理 |
| B10 | 章末舷窗钩子 | environment | 原样并入，补呼吸结雾细节 |

## 候选状态变化

- 人物：新增一次性 POV char-cort（本·科尔特，NASA 值班调度员，43 岁，女儿八岁）——建议登记 canon/characters/char-cort.md；
- 知识：佐藤获知哈珀上传的是三维建模图（强化其怀疑线）；哈珀获知坐标被他人查询；科尔特私存坐标截图并注意到声明落款无航天局；
- 位置：无跨章变化（C001 全章无地球↔月球物理移动）；
- 物件：obj-disk 离线盘接入并写入建模图（状态：由哈珀持有，含坐标后缀与「最后查询时间」异常）；
- 世界规则：勘探者-X 公开使命=氦-3 储量普查（与 RC-001-tech 氦-3 笔记、W06 玉衡精炼厂一致）；
- 伏笔：HK-001 收口、HK-002 开启、MY-002 登场、BL-002 官方定性种子、char-sato 怀疑埋线。

## 丢弃、变形与冲突

- 丢弃或变形内容及原因：无丢弃；对白与白描在授权节拍内扩写（字数下限要求）。
- 未解决冲突：无。
- 新增事实均已在对应层文件登记；全部位于任务包允许清单或由序章在场事实推演。
- 下一动作：continuity_editor
