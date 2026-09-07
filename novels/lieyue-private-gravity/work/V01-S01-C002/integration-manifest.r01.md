---
schema_version: 2
artifact_type: integration_manifest
manifest_id: INT-V01-S01-C002-r01
run_id: RUN-20260903-bcf665c9
role: chapter_integrator
chapter_id: V01-S01-C002
packet_id: PKT-V01-S01-C002-v001
packet_hash: "sha256:d484aece9b5f24e75a82e11118edadd2aa0b8df0e67676447a514a6c7214d2b8"
contract_hash: "sha256:a5bffa066c5caa57cc8e9f04f77137e1cb283e6c7922822dbbeb2e907667ac44"
input_hash: "sha256:4c333432a9eb2c4e5ba21a08f89be2515e8e478fb497d809cd074fa6de9de027"
revision: r01
integrated_draft: work/V01-S01-C002/integrated.r01.md
integrated_hash: "sha256:41b536a91d40a78fb06a0425d4e53e52c16c85608199838d4f6767b485dbab12"
source_artifacts:
  environment:
    path: work/V01-S01-C002/environment.r00.md
    hash: "sha256:da1698cdf9efbccb803df6f36722f5e812acf36248f86da81ac75c7d111b0c3f"
    lane_mode: prose
  character:
    path: work/V01-S01-C002/character.r00.md
    hash: "sha256:2693ee7a2522efc2756ea4de82d904da823708c8c57054f8f55642f18fa2e5ce"
    lane_mode: constraints
  dialogue:
    path: work/V01-S01-C002/dialogue.r00.md
    hash: "sha256:a597ad2eb617ca8972dae8fb88e4c4ceb9caf70f34f5433ed87f2bf04e89fcb5"
    lane_mode: fragments
selected_roles: [environment, character, dialogue]
prose_owners:
  B01: environment
  B02: chapter_integrator
  B03: chapter_integrator
  B04: environment
covered_beats: [B01, B02, B03, B04]
body_han_count: 3683
status: produced
continuity_ready: true
---

# V01-S01-C002 章节整合清单 r01

## 来源层与哈希

| 工种 | 文件 | 输出哈希 | lane_mode | 使用状态 |
| --- | --- | --- | --- | --- |
| environment | `work/V01-S01-C002/environment.r00.md` | `sha256:da1698cdf9efbccb803df6f36722f5e812acf36248f86da81ac75c7d111b0c3f` | prose | accepted；B01/B04唯一正文骨架已吸收并统一连接 |
| character | `work/V01-S01-C002/character.r00.md` | `sha256:2693ee7a2522efc2756ea4de82d904da823708c8c57054f8f55642f18fa2e5ce` | constraints | accepted；约束林岚/维斯的知识、动机、行为与声音，不作为连续正文 |
| dialogue | `work/V01-S01-C002/dialogue.r00.md` | `sha256:a597ad2eb617ca8972dae8fb88e4c4ceb9caf70f34f5433ed87f2bf04e89fcb5` | fragments | partial；仅选用D01—D04中改变审查、签约与接口状态的短句并作语体归一 |

三份选定层均为`validated`，声明并绑定相同的packet、contract与input hash；未纳入任何未选层、旧packet层、被拒层或外部正文。

## 正文字数与输出哈希

- 正文计数：`3683`个Unicode Han字符，满足冻结目标`3300—3800`。
- 计数正则：`[\u3400-\u4DBF\u4E00-\u9FFF]`。
- 排除项：YAML frontmatter、Markdown标题行、HTML beat标记；场景分隔线不含汉字。
- 候选稿：`work/V01-S01-C002/integrated.r01.md`。
- 候选稿哈希：`sha256:41b536a91d40a78fb06a0425d4e53e52c16c85608199838d4f6767b485dbab12`。

## 节拍来源映射

| Beat ID | 场景/段落 | 来源层 | 处理说明 |
| --- | --- | --- | --- |
| B01 | SC01：2035北京；停摆月样柜、融资灰条、附件层级 | environment主正文；character约束；dialogue仅过渡支持 | 保留environment的观察顺序、样柜静默与倒计时压力；压缩重复说明；集团/合资主体的虚构边界统一记录于本清单；不提前解释51%或创建工作页 |
| B02 | SC01：林岚拆解51%、质询、审批推进、合法派生页入卷 | chapter_integrator主正文；character约束；dialogue D01/D02片段 | 新写唯一授权节拍；将股权、董事否决、包销、运营维护与数据接口按运行后果展开；林岚只在法定系统生成一页官方派生件，未复制或私带源合同 |
| B03 | SC02：2038新加坡；三类短会、虚构美国协议签章与跨项目权益落地 | chapter_integrator主正文；character约束；dialogue D03/D04片段 | 新写唯一授权节拍；责任方、融资/保险方、资源方各用不同问题进入同一控制栈；明示登记国管辖、国家授权/持续监督/发射登记责任及非领土主权边界 |
| B04 | SC02：签后归档替代、同一错码、一般保留规则、自由港待协调 | environment主正文；character约束；dialogue仅极短收束支持 | 保留environment的状态屏、归档、错码与议题卡骨架；按CON-C002-03删去具体工作页存续确认；仅写维斯可见的一般保留规则及他不能查看其他法域派生记录的边界 |

## 候选状态与模块变化

- **时间/位置**：开场明确回溯至2035北京虚构融资审查室；独立`---`后以“2038年／新加坡”时间地点卡切换至虚构签约后台。两个场景没有意识串线，林岚与维斯未相识。
- **资源/控制**：公共项目维持资金趋零，集团资金成为唯一完成核验的可见续接来源；中国虚构合资项目的51%股权、董事否决、长期包销、运营维护与数据接口作为同包权益落地；虚构美国协议将登记物体管辖接口、临时安全区、保密仲裁、融资介入、资源许可与运行服务叠加。
- **法律边界**：月面领土未转让；“治外法权”仅为外部政治标题；国家授权、持续监督、发射/登记责任以及资源国内法名义均保留。保密仲裁仅处理签约方商业争议，step-in rights受违约期和退出条件限制。
- **人物/信念**：林岚承认项目真实缺资，但把“救助”重估为附带组合控制期权的救助；维斯知道依赖会形成，却继续将其自我解释为责任分配与连续服务。二人均不知2048空腔、Y、教派、达摩克利斯或武器终局。
- **物件**：`obj-contract-anomaly-page`在B02由林岚依法创建，只含来源包、条款路径、控制摘要、`CONTINUTY_SERVICE`与“需复核”；正式入卷，char-lin持工作保管权。B04源草案读取入口被生效文本替代，但记录未销毁，该工作页仍存仅属冻结packet要求的候选物件delta，不在SC02正文确认，未向维斯披露。
- **hook_payoff / HK-002**：open；“51%究竟控制什么”由百分比推进为可追踪的运行权组合，未提前兑现C004—C006的账物后果。
- **belief_matrix / BL-002**：active；白衣骑士式救助仍解决真实停摆，但不再只是资金输入；签约方仍可相信未来可收回，维斯仍以效率合理化。
- **mystery_lifecycle / CL-002**：introduced/open/high；林岚仅见并记录第一处错码；维斯与读者见两个法域包重复，支持统一模板链，竞争解释仍包括普通模板疏漏、跨项目沿用或抄用，不能独证阴谋。
- **epoch_transition / EP-002、EP-003、EP-004**：EP-002以2035制度来源完成；EP-003以明确时间卡完成2035→2038和权益固化；EP-004仅将科研自由港置于待协调/待立法，不演出2042结果。
- **narrative_contract / NC-002**：第三人称过去时近距离限知；SC01仅林岚、SC02仅维斯；SC02只呈现维斯可见的一般保留规则与清单边界；特定工作页末态仅留于候选delta，不让维斯知情。
- **lore_admission / LORE-002/003**：太空法仅随当场条款争议入文；氦-3仅写为ppb级、回报不确定的融资与承购对象，不宣称成熟聚变经济。
- **世界规则**：无新增规则；执行W-001、W-009、W-010与NC-002既有边界。

## 丢弃、变形与冲突

- environment的B01/B04作为唯一连续正文基底接受；为控制篇幅与统一语气，压缩了相邻说明，未改变节拍触发、行动和结果。
- environment B04原提案让维斯所在界面短暂显示2035工作页元数据；character硬约束明确“维斯也不知道该页存在”。r00改成客观存续陈述后仍被连续性报告判定越权。r01按CON-C002-03仅保留维斯可见的一般保留规则及不可见范围，具体工作页存续移出SC02正文，保留在候选delta。
- dialogue层仅部分采用：林岚的利润/运行、非紧急排程和资金期限问答经压缩；维斯的责任/去冲突、仲裁、融资介入及市场连续性语句经改写。其余等价候选舍弃，避免把短会写成长篇演说。
- character层不含连续正文，只转译为知识、动作、信念与声音限制；未固化未冻结年龄、履历、私人关系或生理特征。
- 未采用具体日期、真实官员、真实合资企业、真实协议、预算金额、氦-3产量/利润率、主权让渡、贿赂、秘密军事条款或后续武器信息。
- **未解决冲突**：无。上述层间呈现差异已按packet与人物知识硬边界完成可逆变形，不改变事件事实。
- **未解决占位**：无。

## 本轮修复授权与虚构说明

- 修复任务：CON-C002-03；父级导演明确授权写入 `work/V01-S01-C002/integrated.r01.md` 与 `work/V01-S01-C002/integration-manifest.r01.md`。此为原packet所列r00输出路径的版本增量授权，packet本体及其hash/contract不变；旧版全部保留。
- 修复来源：`continuity/V01-S01-C002.r01.md`。基线稿hash为 `sha256:31b88fbcbf211bbc467f97ef6db6e2a1a0a06c366410bdbb5807ab761cfac915`；基线manifest为 `sha256:d9eaf9ba76efe83cb4e34520e087c29e8deba71881788f2a45bb7a1234d2d7b7`。
- 除B04知识越界修复与正文虚构标签接缝清理外，未改其他事件、物件、角色边界、错码或模块结果。未修改任何state/canon/正式章节。
- 作者说明（供总书前置）：索罗斯航天系统集团及本章所写合资企业、协议、官员和签约会均为小说虚构，与现实同名个人或机构无关；未来政治交易不指称现实事件。原正文穿插的“虚构的／纯虚构的”标签在此统一说明，以维持人物限知叙述。
- 旧连续性报告为r00的revise记录，不能充当r01通过证据；r01仍须重新审计。

## 下一动作

将候选稿及其精确哈希`sha256:41b536a91d40a78fb06a0425d4e53e52c16c85608199838d4f6767b485dbab12`交给`continuity_editor`独立审核；连续性通过后再交`review_editor`。候选稿与清单均不得自行批准或移动到`chapters/`。
