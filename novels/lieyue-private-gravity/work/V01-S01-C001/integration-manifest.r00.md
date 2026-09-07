---
schema_version: 2
artifact_type: integration_manifest
manifest_id: INT-V01-S01-C001-r00
chapter_id: V01-S01-C001
packet_id: PKT-V01-S01-C001-v001
packet_hash: "sha256:aef9c8eded31b8187bba9e87dcc4175eab64a168dc85fd6031554dbec8d5709e"
contract_hash: "sha256:3999039271baf83593863da805f5b0d82981d697046ae38250853a4daf348048"
input_hash: "sha256:c6424e07f71c7db8e2b9c859b2a613f8a5d62bb3d4c5e1287b7282c3445bafed"
integrated_draft: work/V01-S01-C001/integrated.r00.md
integrated_hash: "sha256:ebbf94ae4c8e4edeca6b2015c9d9a8481d633865dfac85d1a0e38195aa02c47c"
source_artifacts:
  environment:
    path: work/V01-S01-C001/environment.r00.md
    hash: "sha256:aecbbdb5e78c1f938b45ab7f6b3437b94f0078b2addca7432014955edc7ebe7b"
  character:
    path: work/V01-S01-C001/character.r00.md
    hash: "sha256:294a35cd701a92e27d5db09ed8942df5c3baed7a354f3f1324524578983dfc77"
  dialogue:
    path: work/V01-S01-C001/dialogue.r00.md
    hash: "sha256:a9e6efd56d4b71bd50c136cf13117980c90883a1b1ca85d9e690a38ddb7a20cc"
selected_roles: [environment, character, dialogue]
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: environment
  B04: chapter_integrator
covered_beats: [B01, B02, B03, B04]
body_han_count: 3568
status: produced
continuity_ready: true
---

# V01-S01-C001 章节整合清单 r00

## 来源层与哈希

| 工种 | 文件 | 输出哈希 | lane_mode | 使用状态 |
| --- | --- | --- | --- | --- |
| environment | `work/V01-S01-C001/environment.r00.md` | `sha256:aecbbdb5e78c1f938b45ab7f6b3437b94f0078b2addca7432014955edc7ebe7b` | prose | accepted；B01/B03 唯一正文骨架被吸收并统一连接 |
| character | `work/V01-S01-C001/character.r00.md` | `sha256:294a35cd701a92e27d5db09ed8942df5c3baed7a354f3f1324524578983dfc77` | constraints | accepted；用于两位 POV 的知识、信念、动作与声音边界 |
| dialogue | `work/V01-S01-C001/dialogue.r00.md` | `sha256:a9e6efd56d4b71bd50c136cf13117980c90883a1b1ca85d9e690a38ddb7a20cc` | fragments | partial；仅择取会改变权限、记录或行动的短句 |

三份层均声明并绑定同一 packet、contract 与 input hash；无缺失层、拒绝层、旧 packet 层或契约冲突。

## 正文字数校验

- 计数结果：`3568` 个 Unicode Han 字符，满足冻结目标 `3400—3800`。
- 计数正则：`[\u3400-\u4DBF\u4E00-\u9FFF]`。
- 排除项：YAML frontmatter、Markdown 标题行、HTML beat 标记；场景分隔线不含汉字，本来也不计。
- 候选稿哈希：`sha256:ebbf94ae4c8e4edeca6b2015c9d9a8481d633865dfac85d1a0e38195aa02c47c`。

## 节拍来源映射

| Beat ID | 场景/段落 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | SC01：余振、主内容/健康通道分层、权限倒计时 | environment 主正文；character 约束；dialogue D01-A 片段 | 保留 environment 的空间、器具、真空与中继边界；加入极短程序对白并删除重复说明，未提前执行剂量计动作 |
| B02 | SC01：陌生校验痕迹、有限校验片、剂量计、缓存收权 | chapter_integrator 主正文；character 约束；dialogue D02-A/B 片段 | 独立补写唯一授权节拍；抽象为既有维护功能与结果，不提供接口参数、绕权或隐匿步骤；剂量计原件仍由哈珀亲持 |
| B03 | SC02：四类界面、地面接收钟、外墙投影、安保定性 | environment 主正文；character 约束；dialogue D03-A 片段 | 保留 environment 的联络室/走廊空间与数据分层；加入米娅程序问答，明确 NASA 虚构接口人员仅按职责观察，不写机构共谋 |
| B04 | SC02：授权截图、同漂移、证据等级、2035 入口 | chapter_integrator 主正文；character 约束；dialogue D04-B/C 片段 | 独立补写截图与比较；结论限为中等可靠、不能排除共同时间来源；以已保存记录和最早授权年份打开 EP-002，不进入 C002 场景 |

## 候选状态与模块变化

- **时间/位置**：SC01 自 2048-03-12 断链后约二十分钟起，哈珀始终在月背压力勘探舱；独立 `---` 后转入同日 SC02，米娅仅在虚构 NASA 接口工作位、短走廊可见点与授权终端间移动。
- **知识**：哈珀确认科学内容面与最低健康数据面被区别处置，并只把陌生校验痕迹识别为未知异常；米娅确认载波、帧头/序号和健康遥测仍在而科学内容不可见，不知道空腔或月背现场动作。
- **物件**：`local-raw-cache` 从有限可访问转为受控保全且当前角色不可访问；`obj-dosimeter-shard` 在 B02 创建，有限校验片写入哈珀个人剂量计，原件由哈珀亲自持有且无转交；米娅的授权截图在 B04 创建并留在授权事件记录中。
- **人物/关系**：哈珀仍表面服从，胁迫与主动共犯责任并存，尚未公开反抗或完成赎罪；米娅由故障分类转为保存竞争解释。两人互不相知、无通信、无关系变化。
- **hook_payoff / HK-001**：保持 open；只增加制度化隐瞒证据，不回答空腔用途。
- **belief_matrix / BL-001**：对米娅而言，“热故障”由方便的单一分类降为竞争假说；未扩写公众认知。
- **epoch_transition / EP-001、EP-002**：EP-001 完成 `local-raw-cache → obj-dosimeter-shard`；B04 以最早可追溯授权年份 `2035` 打开 EP-002 回溯入口。
- **mystery_lifecycle / CL-001**：introduced/open；投影脉冲和帧头漂移同向、同节拍，可靠性 medium；共同维护时钟、转录/排队误差、自然误差或伪造仍是竞争解释。
- **consequence_echo / CE-001**：熄灭状态灯、工程被动语态与剂量计贴身持有使共犯羞耻物件化；情绪未归零。
- **narrative_contract / NC-001**：两场均为第三人称过去时近距离限知；切场后无意识串线。
- **lore_admission / LORE-001**：仅以可见界面呈现内容层可替换、独立元数据仍在；无通信架构百科说明。
- **世界规则**：无新增或变更世界规则；沿用 W-001/W-002/W-004/W-005/W-006/W-007。

## 丢弃、变形与冲突

- environment 的 B01/B03 均被接受为唯一连续正文来源；为整章语体与节奏，压缩了个别重复的“安全项目照常/不同权限无人拼接”说明，并在原有动作位嵌入短对白，未改变节拍结果。
- dialogue 只部分采用：D01-A、D03-A 的必要句经轻微归一；D02-A/B 合并为异步通知与最低回应；D04-B/C 仅保留事件号、时间和未知来源记录逻辑。其余同功能候选全部舍弃，避免对白堆叠和重复解释。
- character 层不含连续正文，仅将其动作、知识、责任与信念约束转换为叙事执行；未把建议表情固化为跨章生理特征。
- 未采用具体钟点、城市、天气、中继名称、协议字段、缓存容量、设备接口、存储方法、空腔尺寸或投影部署方式。
- 未解决冲突：无。
- 未解决占位：无。

## 下一动作

将候选稿及其精确哈希 `sha256:ebbf94ae4c8e4edeca6b2015c9d9a8481d633865dfac85d1a0e38195aa02c47c` 交给 `continuity_editor`；连续性通过后再交 `review_editor`。本清单与候选稿均不得自行批准或移动到 `chapters/`。
