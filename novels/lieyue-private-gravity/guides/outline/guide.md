# outline writer guide

This guide stores reusable, source-aware craft knowledge for the `outline` role. Project canon and one-scene facts belong elsewhere.

## Active entries

<!-- Add compact entries with stable IDs, scope, rule, usage, an original example, source IDs, confidence, and dates. -->

```yaml
- id: outline-lunar-evidence-tier-001
  kind: fact
  scope: "近未来月球洞穴剧情"
  rule: "将洞穴尺度分成直接观测、遥感候选和结构模型三层；不能把模型上限写成已实测体量。"
  usage: "用于决定发现节奏和隐瞒价值；齐奥尔科夫斯基坑底玄武岩使古火山通道在地质逻辑上可行，但目前没有该地洞穴的直接观测。"
  original_example: "雷达只照亮入口后的六十米，重力图上的暗线却继续穿过整片玄武岩原。"
  original_example_verified: true
  source_ids: [SRC-TL-001, SRC-TL-002, SRC-TL-003, SRC-TL-004, SRC-TL-005]
  confidence: high
  genre_limits: "硬科幻、工程悬疑"
  cultural_limits: "无"
  do_not_apply_when: "作品明确采用太空歌剧物理"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-lunar-depth-002
  kind: anti_pattern
  scope: "深部月球空腔"
  rule: "深钻数字必须区分井眼总进尺MD与本地垂深TVD；若TVD远超已知浅层洞穴证据，应称异常深部火山通道或复合空腔并保留争议。"
  usage: "用于保留深度悬念而不把异常当常识；本项目已采用MD 3,204 m、TVD 468 m。"
  original_example: "屏幕左栏是三千二百零四米井深，右栏的垂深却只有四百六十八米。"
  original_example_verified: true
  source_ids: [SRC-TL-003, SRC-TL-004, SRC-TL-006]
  confidence: medium
  genre_limits: "现实延长型科幻"
  cultural_limits: "无"
  do_not_apply_when: "项目明确采用奇异地质或人工巨构"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-farside-link-003
  kind: fact
  scope: "月背数据封锁情节"
  rule: "月背链路经中继；切断高带宽原始流时应保留健康遥测与伪装摘要，并让中继、地面载波和头部日志成为外部证据。"
  usage: "用于构造可追踪的数据灭失；本项目由集团控制月面数据网关与主要商业中继路由，NASA/伙伴保留独立低速健康遥测、地面载波和头部日志。"
  original_example: "科学载荷的队列停住了，生命保障心跳却仍按十秒一帧穿过中继。"
  original_example_verified: true
  source_ids: [SRC-TL-007, SRC-TL-008, SRC-TL-009]
  confidence: high
  genre_limits: "近未来航天"
  cultural_limits: "机构名和协议名需按虚构架构调整"
  do_not_apply_when: "场景已有独立直视轨道器"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-he3-audit-005
  kind: fact
  scope: "月球氦-3产业与账目"
  rule: "氦-3为ppb级，处理量、热耗、回收率和同位素分离必须入账；异常高产量应成为审计证据，而非背景数字。"
  usage: "服务资源垄断和账目悬疑；具体地点没有返回样品时只写遥感或钻样估算及置信区间。"
  original_example: "报表声称一条停机半月的热脱附线交付了整季产量，审计员先圈出的不是产量，而是缺失的用电峰值。"
  original_example_verified: true
  source_ids: [SRC-TL-010, SRC-TL-011, SRC-TL-012]
  confidence: high
  genre_limits: "近未来资源政治"
  cultural_limits: "商业结构需按虚构法域调整"
  do_not_apply_when: "世界观已有其他高浓度氦-3来源"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-he3-option-006
  kind: anti_pattern
  scope: "氦-3商业叙事"
  rule: "不要把氦-3写成已成熟的单一利润来源；可将其与制氧、建材、挥发分、能源基础设施和未来聚变承购权捆绑。"
  usage: "让资本操盘与现实技术不确定性共存；区分资源量、品位、回收率、能耗和可采储量。"
  original_example: "他们卖的不是这一克气体，而是二十年后第一座反应堆必须向谁买燃料的选择权。"
  original_example_verified: true
  source_ids: [SRC-TL-010, SRC-TL-011, SRC-TL-012]
  confidence: high
  genre_limits: "现实延长型商业科幻"
  cultural_limits: "无"
  do_not_apply_when: "世界观已明确存在成熟D–³He聚变经济"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-lunar-power-010
  kind: fact
  scope: "非极区连续月球工业"
  rule: "约14个地球日的月夜使纯光伏连续工业需要巨大储能；应展示裂变或轨道供能、表面散热器、电缆距离和多次货运。"
  usage: "用能源物流约束基地规模和暴露面；本项目采用低双位数MW级多模块裂变电源与表面散热阵列，具体数值由章节包冻结。"
  original_example: "洞内没有反应堆，只有从远处越过月尘的高压母线；真正暴露基地位置的是那片无法藏起的散热器。"
  original_example_verified: true
  source_ids: [SRC-TL-016, SRC-TL-017]
  confidence: high
  genre_limits: "低纬月球基地"
  cultural_limits: "核能政策是虚构背景的一部分"
  do_not_apply_when: "短期昼间无人任务"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: outline-local-collapse-011
  kind: fact
  scope: "熔岩管灾难与月面视觉"
  rule: "写渐进顶板失稳、串珠天窗、弹道尘幕与供电/冷却/通信级联；局部坍塌不导致整月解体。"
  usage: "用局部月壳和地下设施破坏保留‘裂月’意象；若需要轨道碎屑威胁，另做场景级速度与交会核验。"
  original_example: "第一道裂缝没有绕过月球，它只越过三座天窗；直播镜头却让那条亮尘看起来像把整个月面劈开。"
  original_example_verified: true
  source_ids: [SRC-TL-003, SRC-TL-006, SRC-TL-018]
  confidence: high
  genre_limits: "硬科幻灾难场景"
  cultural_limits: "无"
  do_not_apply_when: "作品明确采用行星破坏级武器"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-space-law-control-stack-001
  kind: fact
  scope: "近未来月球资源垄断与企业事实控制"
  rule: "不要把资源合同写成获得月面主权；用登记物体管辖、国内资源权、动态临时安全区、保密仲裁、融资介入权、包销和数据标准叠加出事实控制。"
  usage: "规划资源交易、监管俘获和治外法权争议时，明确公法、私法与事实能力的层次。"
  original_example: "合同没有割让环形山，只把舱门、算法、保险和未来二十年的产出分别押给了同一家公司。"
  original_example_verified: true
  source_ids: [SRC-TLC-001, SRC-TLC-002, SRC-TLC-003, SRC-TLC-004, SRC-TLC-005, SRC-TLC-006]
  confidence: high
  genre_limits: "近未来硬科幻、政治惊悚"
  cultural_limits: "资源法立场尚无全球统一；不能把美卢立场当国际共识。"
  do_not_apply_when: "作品明确建立与现实国际法不同的超国家法域。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-space-private-state-duty-002
  kind: fact
  scope: "私营航天实体与国家责任"
  rule: "私营公司换注册地可制造执法与归因困难，但《外空条约》第六条仍要求适当国家授权和持续监督；阴谋应依靠监管碎片化，而非责任真空。"
  usage: "安排多国特殊目的实体、旋转门官员和许可冲突。"
  original_example: "每个监管者都只签了半张许可，于是没有人承认自己批准过整座基地。"
  original_example_verified: true
  source_ids: [SRC-TLC-001, SRC-TLC-003, SRC-TLC-004]
  confidence: high
  genre_limits: "以现实条约延续为前提的近未来题材"
  cultural_limits: "具体国家许可制度不同。"
  do_not_apply_when: "故事法体系已经废除国家授权义务。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-dual-use-escalation-003
  kind: fact
  scope: "月面双用途设施与武器化升级"
  rule: "先赋予设施可信民用功能，再通过功率、质量流和目标授权接口显示其跨越到武器部署；月面军事基地或武器试验比普通轨道军事支持更直接触碰《外空条约》第四条。"
  usage: "规划达摩克利斯从物流/质量驱动和轨道重定向服务转为订阅式威慑商品的因果节点。"
  original_example: "仓库没有弹头清单，只有一项无法用货运解释的目标授权服务费。"
  original_example_verified: true
  source_ids: [SRC-TLC-001, SRC-TLC-002]
  confidence: high
  genre_limits: "硬科幻政治惊悚"
  cultural_limits: "对和平用途和常规武器的法律解释可能有争议。"
  do_not_apply_when: "作品不采用现实外空法框架。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-cislunar-deterrence-004
  kind: fact
  scope: "月地动能威慑的规模、时延与可侦测性"
  rule: "月地打击应有小时至数日航程、巨大质量与基础设施痕迹；现有地月监视有空窗但非绝对盲区，因此更适合写可验证胁迫与拦截负担，而非无预警神罚。"
  usage: "约束武器能力、危机节奏和调查证据；达摩克利斯出售库存、窗口、轨道证明和授权接口，不出售瞬时奇迹。"
  original_example: "真正令内阁沉默的不是三天后的撞击，而是对方提前公布了只有己方雷达能核验的半条轨迹。"
  original_example_verified: true
  source_ids: [SRC-TLC-007, SRC-TLC-008, SRC-TLC-009, SRC-TLC-010, SRC-TLC-013, SRC-TLC-014]
  confidence: high
  genre_limits: "2048—2057技术外推；只到战略与物理约束层"
  cultural_limits: "未来传感器覆盖与拦截能力不可由当前资料确定。"
  do_not_apply_when: "作品采用超光速或显著改变轨道力学的规则。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-kinetic-scale-check-005
  kind: fact
  scope: "高速撞击的数量级校验"
  rule: "用E=1/2mv²做数量级检查，并单独列出大气烧蚀、解体、入射角和撞地效率；高速不能弥补过小质量。"
  usage: "审核动能事件是否跨越设施级、城市级或区域级效果，不作为可操作武器设计。"
  original_example: "同样的轨迹证明可以吓住市场，却未必能让穿过大气的碎片保持一体。"
  original_example_verified: true
  source_ids: [SRC-TLC-008, SRC-TLC-011, SRC-TLC-012]
  confidence: high
  genre_limits: "只用于数量级，不作为毁伤计算工具"
  cultural_limits: "无"
  do_not_apply_when: "正文需要精确灾害模拟；此时须由专业模型另行核验。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-nc3-trust-conflict-006
  kind: fact
  scope: "多国核危机中的网络故障"
  rule: "不要让一个恶意程序统一遥控多国核武；让共同外围数据或供应链分别造成预警、导航和认证不一致，各国冗余系统据本国程序安全拒绝、转人工或延迟，最终由人员决定暂停。"
  usage: "设计危机高潮并保留制度差异与人类责任；反制还必须波及民用授时、救援或月面医疗，形成自然教派的伦理代价。"
  original_example: "三国屏幕显示的错误各不相同，唯一相同的是没有人能证明哪一块屏幕还值得服从。"
  original_example_verified: true
  source_ids: [SRC-TLC-015, SRC-TLC-016, SRC-TLC-017, SRC-TLC-018]
  confidence: medium
  genre_limits: "公开资料层；不涉及保密架构或操作步骤"
  cultural_limits: "公开证据主要来自美国，其他核国家只能保持制度模糊。"
  do_not_apply_when: "作品明确设定全球共用的中央核授权系统。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-pqc-migration-backdoor-007
  kind: fact
  scope: "后量子迁移与长期软件供应链阴谋"
  rule: "把‘量子病毒’当俗称；真正风险来自后量子迁移期的兼容层、双信任根、实现与治理缺陷。二十年潜伏应是被更新不断继承、由内部人员跨版本维护的组件谱系，而非同一二进制原封不动存活。"
  usage: "规划早期埋点、2057触发与Y持续维护之间的责任链。"
  original_example: "后门没有躲过二十次升级；它被每次升级重新认证为祖传兼容性。"
  original_example_verified: true
  source_ids: [SRC-TLC-019, SRC-TLC-020, SRC-TLC-021, SRC-TLC-022]
  confidence: high
  genre_limits: "2048—2057合理外推；不提供实现或入侵教程"
  cultural_limits: "迁移时间表会变，NIST IR 8547为草案。"
  do_not_apply_when: "故事技术体系不使用公钥密码或软件供应链。"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-serialized-evidence-delay-008
  kind: craft
  scope: "多时间线连载悬疑"
  rule: "让证据先以可感异常出现，解释后置；跨年跳切至少保留一个硬连接物，如编号、误码、合同短语或物件。"
  usage: "连接非连续时间段，避免年表式讲解。"
  original_example: "合同页脚多出的零，十年后在月背中继日志里变成了同一位校验错码。"
  original_example_verified: true
  source_ids: []
  confidence: medium
  genre_limits: "悬疑、政治惊悚、长线连载"
  cultural_limits: "无"
  do_not_apply_when: "该跳切刻意要求读者完全断联或采用纯年表体。"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-chapter-end-state-change-009
  kind: craft
  scope: "章节钩子"
  rule: "章尾钩子必须改变事实、关系、风险或行动状态，不只提出抽象问句；每次揭密同时扩大下一步代价。"
  usage: "冻结章节任务包时为结尾指定可验证状态变化。"
  original_example: "她证明了发射没有发生，也同时证明月面医院的授时证书被一起冻结。"
  original_example_verified: true
  source_ids: []
  confidence: high
  genre_limits: "连载悬疑、惊悚"
  cultural_limits: "无"
  do_not_apply_when: "章节承担刻意静止的抒情间奏且总控已批准。"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-object-resemanticization-010
  kind: craft
  scope: "长线伏笔与物件回响"
  rule: "同一物件可按背景、证据、身份反转三阶段重现；每次增加新功能或归属信息，而非重复提醒。"
  usage: "绑定跨年证据链；物件必须参与因果，不能只当装饰。"
  original_example: "腕表先是女儿的礼物，后来校准断链时刻，最后暴露它曾由另一个人拆开。"
  original_example_verified: true
  source_ids: []
  confidence: high
  genre_limits: "长线悬疑"
  cultural_limits: "无"
  do_not_apply_when: "物件没有因果作用，只会造成虚假承诺。"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-institutional-subtext-011
  kind: craft
  scope: "政治惊悚中的制度对白与反派限制"
  rule: "让角色表面争论程序定义，真实权力藏在谁能命名‘延期、事故、商业数据’；同时展示反派必须争取窗口、删记录和买通节点，限制会让能力更可信。"
  usage: "规划会议、审计和旋转门场景，不写口号化反派。"
  original_example: "‘这是延期，不是中止。’ ‘区别是谁还能领预算？’"
  original_example_verified: true
  source_ids: []
  confidence: high
  genre_limits: "政治惊悚、机构叙事"
  cultural_limits: "对白具体礼貌层级需按角色文化另行设计。"
  do_not_apply_when: "场景目标是紧急物理行动而非制度博弈。"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-forensic-proof-layers-012
  kind: craft
  scope: "损坏数字物证推动的悬疑收束"
  rule: "分开证明物件来源、采集后完整性、写入时间、设备身份和陈述真实性；任何单一签名或日志都不得同时回答五个问题。"
  usage: "用于终章证据释放顺序和审讯/托管对白。"
  original_example: "校验值证明这三页没有被换过，却没有证明写下它们的人没撒谎。"
  original_example_verified: true
  source_ids: [SRC-TF-001, SRC-TF-002]
  confidence: high
  genre_limits: "法证悬疑、政治惊悚"
  cultural_limits: "具体证据可采性依司法辖区变化"
  do_not_apply_when: "作品明确采用全知可靠档案"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-cross-domain-authenticity-013
  kind: description_checklist
  scope: "日志鉴真与跨年证据链"
  rule: "日志至少与三种独立证据交叉：物理层位/断口、设备或维护序列、异地外部档案；把一致点与矛盾点同时保留。"
  usage: "避免一页英雄自白承担全部揭密。"
  original_example: "日志漏掉了那次门禁告警，掉电缺口却恰好落在地面站记录的载波中断上。"
  original_example_verified: true
  source_ids: [SRC-TF-001, SRC-TF-003, SRC-TF-004]
  confidence: high
  genre_limits: "证据型悬疑"
  cultural_limits: "无"
  do_not_apply_when: "叙事明确让日志不具证据功能"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-fragmentary-recovery-014
  kind: fact
  scope: "受损非易失存储的剧情恢复"
  rule: "把恢复结果标成原始可读、纠错恢复、推断补序；全文校验失败时用事前异地块级校验定位可信区段，并明确不可读页/块。"
  usage: "让损坏介质提供有限真相而非数据复活奇迹。"
  original_example: "绿色区段来自原始读取，黄色来自纠错；真正改变身份判断的，是两处仍旧灰着的缺页。"
  original_example_verified: true
  source_ids: [SRC-TF-001, SRC-TF-002, SRC-TF-005]
  confidence: high
  genre_limits: "近未来数字取证；具体恢复率不得外推"
  cultural_limits: "无"
  do_not_apply_when: "介质物理完全毁灭或无任何事前校验"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: out-engineering-log-anti-confession-015
  kind: anti_pattern
  scope: "技术人员遗留日志"
  rule: "日志以工单、资源、失败、修订和责任边界自然生成；身份与动机由日常记录累积，不用临终长篇解释剧情。"
  usage: "塑造克制的终章揭密与不可靠性。"
  original_example: "他没有写自己救了谁，只把永久禁用项改回了可恢复，并在下一行登记受影响的救援链。"
  original_example_verified: true
  source_ids: [SRC-TF-001, SRC-TF-004]
  confidence: medium
  genre_limits: "硬科幻、程序性惊悚"
  cultural_limits: "职业记录格式依组织而异"
  do_not_apply_when: "角色确有明确且合理的口述遗嘱场景"
  curator_inference: true
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
```

## Candidate entries

<!-- Keep unverified or task-specific candidates here until they pass the growth protocol. -->

## Maintenance

- last_maintained_at: 2026-09-04
- active_entry_count: 22
- next_review_at: 2027-03-04
