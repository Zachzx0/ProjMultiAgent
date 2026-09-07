---
schema_version: 2
ledger_version: 1
outline_version: 1
revision_round: 2
status: draft
active_modules: [hook_payoff, belief_matrix, epoch_transition, mystery_lifecycle, consequence_echo, narrative_contract, lore_admission]
conditional_modules: {tactical_action: [V01-S03-C008, V01-S03-C009]}
---

# 《裂月：私有引力》Story Ledger v1

> 本表只记录大纲计划，不是已发生正史。只有批准章节的 delta 才能进入 canon。所有 `verification_needed` 内容在研究合并前不得在正文中写作确定事实。

## Hooks and payoffs

| Hook ID | Opened | Type | Open question / promised payoff | Window | 延期升级 | Status / paid at |
| --- | --- | --- | --- | --- | --- | --- |
| HK-001 | 序章/C001 | revelation | 空腔将被用来做什么？回收必须把地质秘密、达摩克利斯和公开证据连成一链 | C004–C009 | C004 给武器轮廓，C007 给参数，不可只重复“神秘基地” | open / planned C009 |
| HK-002 | C002 | systemic | 51%经济权益究竟控制了什么？须揭示账务、维护和物料调度实权 | C004–C006 | 每延一章新增可量化的账/物不守恒 | open / planned C006 |
| HK-003 | C003 | revelation | “子宫工程”孕育的是城市还是武器？ | C004–C007 | C004 显示双用途接口，C007 验证授权能力 | open / planned C007 |
| HK-004 | C005 | revelation | 产品目录录音和内部水印由谁留下？ | C008–C010 | C008 只确认维护链内应，姓名继续后置 | open / planned C010 |
| HK-005 | C006 | systemic | 分布证据能否抵抗集中灭证？ | C009 | C007 必须新增互证节点 | open / planned C009 |
| HK-006 | C007 | decision | 双轨应对会阻止还是加剧误判？ | C008 | C008 同时显示验证收益与高戒备代价 | open / planned C008 |
| HK-007 | C008 | action/systemic | 清洗协议将毁掉证据还是公开罪证？ | C009 | 不得跨章拖延 | open / planned C009 |
| HK-008 | C010 | revelation | 持续信号在寻找谁、谁有权接收？ | intentionally_open | 若续卷启用，先证明信号来源而非直接揭接收者 | intentionally_open / — |

## Belief matrix

| ID | Proposition | Actual truth | Reader belief progression | POV / faction beliefs | Deception owner | Reveal window | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BL-001 | 2048 断链只是技术故障 | 集团主动切断并伪造摘要 | 序章即知人为；C001 知制度化，但不知全链 | 哈珀知主动；米娅怀疑；公众被告知故障 | char-weiss/集团虚构通信部 | C001–C004 | active |
| BL-002 | 白衣骑士资金只是救助 | 救助捆绑资源、数据、维护和争议隔离，制造依赖 | C002 由合同错别码识破 | 林岚怀疑；签约方相信可日后收回；维斯知控制期权 | char-weiss | C002–C006 | active |
| BL-003 | 自然教派是纯粹破坏者或纯粹救世主 | 内部含公开派、证据派、激进派；其反制既阻止灾难也伤及公共系统 | C001 看警告，C003见泄密副作用，C008见伦理分裂 | 林岚 C006 前倾向高风险未知方；集团宣传为单一极端组织 | 集团宣传/教派自我神话 | C003–C009 | active |
| BL-004 | 达摩克利斯是一件单独武器 | 它是双用途物流、传感、轨道和授权构成的可否认服务网络 | C004 知网络轮廓，C005知商品，C007获参数验证 | 哈珀知物理接口；林岚至C007才确认；客户把它当服务 | char-weiss | C004–C007 | active |
| BL-005 | 达乌德和三工程师之死证明教派内讧 | 通信记录被虚构赫卡忒承包链嫁祸，教派确实接触过证据但非凶手 | C005 留疑，C006见重复模式，C009文件坐实 | 林岚坚持 unknown；公众受舆论引导 | 赫卡忒风险管理（虚构） | C005–C009 | active |
| BL-006 | 技术员 Y 是自由行动的英雄或集团同谋 | 杨砚同时受家属胁迫、维持系统并主动限制月蚀计划伤害 | 先见 Y-0 痕迹，C008见伦理选择，C010以日志物证确认 | 哈珀只知沉默同事；教派激进派视其软弱；集团视其受控 | 集团胁迫 + Y 有意最小披露 | C008–C010 | active |
| BL-007 | 2057 多方故障来自互相攻击 | 俄方处发射前任务装订阶段且预置安全偏置令轨迹校验无效，并无已发射核武实时改轨；中方签名不一致使引信保持安全态；美方任务规划/导航完整性告警冲突。各自转人工，人员选择完成制动 | C008 随林岚从“核弹轨道偏移”等新闻简写转向差异化共同供应链故障 | 各国初信敌袭；克罗斯/林岚主张先验签 | 集团误判材料 | C008 | active; researched boundary + fictional extrapolation |
| BL-008 | “碎月”意味着月球整体破裂 | 只发生设施/浅层月壳局部坍塌和镜阵列破裂 | 书名制造隐喻期待，C009明确物理尺度 | 哈珀现场可见局部；地球公众先被画面误导 | 非人物欺骗；视觉歧义 | C009 | active; verification_needed |

## Mystery lifecycle

| Clue ID | Introduced | Surface reading | Alternatives | Reliability / seen by | Planned test | Status / resolution |
| --- | --- | --- | --- | --- | --- | --- |
| CL-001 | C001 | 投影脉冲与失联时间戳的共同漂移是巧合 | 同一维护时钟；伪造；自然误差 | medium；米娅、读者 | C003 Y-0水印、C006舍入序列、C010信标头交叉 | open / planned resolved C010 |
| CL-002 | C002 | 两法域合同相同错别码是模板疏漏 | 同一生成器与控制条款；抄袭 | high；林岚、读者 | 对照 C005 目录生成记录 | open / planned resolved C005 |
| CL-003 | C003 | 未撤销旧认证链是管理失误 | 内应保留；集团诱捕；遗留兼容性 | medium；维斯、读者 | C007合法令牌指纹、C008审计包 | open / planned resolved C008 |
| CL-004 | C004 | 巡视器符号是教派干扰或数据损坏 | 月面内应一次性警告；集团假旗 | medium；林岚、读者 | 振动谱与哈珀校验片、C010日志核对 | open / planned resolved C010 |
| CL-005 | C005 | 达乌德电脑通信证明教派关联死亡 | 真接触但被嫁祸；死后植入 | low-medium；林岚、公众 | 时间戳与赫卡忒清洗日志核对 | open / planned resolved C009 |
| CL-006 | C007 | 肉眼涂鸦而监控无影代表“隐形人” | 合法维护窗口替换；设备失真；内部表演 | high现场/low归因；哈珀 | 旧撤销链和清洗审计比对 | open / planned resolved C009 |
| CL-007 | C010 | 信号地址属于不存在的自治信托 | 预置死信箱；残余集团；新托管者；Y存活 | source high/content unknown；沈、读者 | 本卷不测试载荷，只验证来源与持续性 | intentionally_open |
| CL-008 | C003 | Y-0账户的个人通联配额被列作维护许可条件 | 普通安保约束；被控制人员；诱捕字段 | medium；维斯、读者；C007哈珀见保障状态 | C007/C008观察“附属受益人健康保险待复核/冻结”，C010以信标审计摘要和日志交叉回读 | open / planned resolved C010；不得提前给真名或家属细节 |

## Epoch transitions

| Epoch ID | Boundary | People / inherited knowledge | Institutions / technology / resources delta | Inherited promises / object | Theme anchor | Status |
| --- | --- | --- | --- | --- | --- | --- |
| EP-001 | 序章→C001，同日连续性桥 | 哈珀刚成共犯；地球不知空腔 | 集团控制网关/主中继/商业路由和清洗层；独立低速健康遥测、地面载波/帧头日志仍在 | 本地缓存→哈珀个人剂量计校验片 | 边界被通信所有权改写 | planned；C001 active |
| EP-002 | C001 2048→C002 2035 | 明示回溯；林岚年轻、尚不识哈珀 | 国家计划缺资，集团刚扩张 | 读者带着“断链后果”看合同起因 | 结果先于原因 | planned |
| EP-003 | 2035→2038（C002内） | 林岚保留附件记忆；维斯权力上升 | 救助资本变长期经济控制 | 合同错别码 | 暂时救助固化为结构 | planned |
| EP-004 | C002 2038→C003 2042 | 虚构前 ESA 轨道基础设施司副司长瓦尔加转任集团高管；集团依赖扩大 | 自由港、集中认证、暗网抗议语汇形成 | 错别码、51%权益 | 公职知识进入私法外壳；不归责 ESA | planned |
| EP-005 | C003 2042→C004 2048–52 | 哈珀/Y进入月背体系；林岚记得旧附件；Y受控痕迹以通联配额出现 | `MD=3204m/TVD=468m` 空腔内建设；既有裂隙受热循环/施工扰动，主动支护与冷却成为长期依赖 | Y-0、撤销链、子宫工程 | 制度飞地变物理飞地 | planned; performance verification_needed |
| EP-006 | C005 2052→C006 2055 | 达乌德死亡；三工程师成为知情人 | 商品化威慑造成持续物料异常；反极端框架强化 | 缺页附件、录音 | 商品目录产生尸体和账差 | planned |
| EP-007 | C007 2056→C008/9 2057 | 林/哈珀/克罗斯形成弱连接；哈珀以内部清洗调查负责人身份由日内瓦被派回月背并携个人剂量计；Y真名仍未知，通联配额/保障状态显示其受控且他持续主动维护兼容链 | 多方高戒备、外围共同承包链广泛部署；最终授权仍彼此隔离 | 校验片、参数切片、分布托管、保障状态签名 | 依赖成为共同脆弱性，但胁迫不取消责任 | planned; researched boundary + fictional extrapolation |
| EP-008 | C009 2057→C010 2065 | Y失踪；林岚转顾问；沈承接调查 | 集团解体资产多国托管，遗址制度化 | 审计匣公开、信标待发掘 | 历史现场仍在发命令 | planned |

## Consequence echoes

| Echo ID | Subject | Source event | Wound / debt | Coping / trigger | Observable change | Recovery condition | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CE-001 | char-harper | 序章断链 | 共犯羞耻和对女儿被利用的愧疚 | 用工程术语回避道德词；遇状态灯熄灭即失眠 | C004拒绝说“武器”，C007冒险联系，C009公开点名责任 | 公开证词但不免除责任 | active |
| CE-002 | char-lin | 达乌德死亡 | 未能及时保护告密者的债 | 不再把单一证人留在中心系统 | C006改用分片，C009不发布未核指控 | 证据可验证且死者不被工具化 | active |
| CE-003 | char-lin | C006三工程师死亡 | 对“完整证据优先”的信念破裂 | 空工位/撤销账号触发克制性愤怒 | 对人少承诺，对保管链要求更严 | C009公开姓名和证据来源 | active |
| CE-004 | char-y | 长期家属胁迫和维护共谋 | 每次维持系统都可能延长武器寿命 | C003通联配额、C007/C008保障状态是压力痕迹；他仍主动把最终权拆成多方触发并拒绝永久破坏 | C008与教派激进派决裂，同时留下可审计信标 | C010日志与信标证明胁迫并承认主动责任，不求洗白 | active |
| CE-005 | 公众/幸存者 | C009局部坍塌 | 反制救下人类也毁伤月面设施和生命 | 对“英雄黑客”叙事保持抵抗 | C010遗址争夺和托管不信任 | intentionally_unresolved | active |
| CE-006 | 月面救援人员/民用用户 | C008外围信任层阻断 | 救援调度和民用授时同步告警，反制产生非战斗受害者 | 教派激进派淡化，Y和林岚坚持写入审计包 | C009公开材料保留受害清单，C010日志承担责任 | 不以阻止核危机抹除附带损害 | active |

## Narrative contracts

| Contract ID | Scenes | POV / reliability | Knowledge source | Allowed inference | Forbidden overreach |
| --- | --- | --- | --- | --- | --- |
| NC-001 | C001-SC01/02 | 哈珀、米娅；可靠但受限 | 设备、通话、墙面、日志 | 可怀疑协同事件 | 不知投影者、Y、武器用途 |
| NC-002 | C002-SC01/02 | 林岚、维斯；可靠，维斯自我合理化 | 合同、会议、记忆 | 可推断控制期权 | 不把未来武器意图写成此时既定内心事实 |
| NC-003 | C003-SC01/02 | 虚构前 ESA 官员瓦尔加、维斯；可靠但利益偏置 | 听证、任命、泄露图、权限/通联配额审计 | 可疑内部账户和受控可能 | 不确认 Y-0 身份或通联对象 |
| NC-004 | C004-SC01/02 | 哈珀、林岚；可靠且材料受限 | 施工接口、授权演练、残包 | 哈珀可推断武器化；林岚可推断物理施工 | 不知客户或发信者 |
| NC-005 | C005-SC01/02 | 维斯、林岚 | 产品会、录音、电脑镜像、封套 | 可提出嫁祸假说 | C009前不坐实死亡责任 |
| NC-006 | C006 | 林岚 | 审计表、证人话语、死亡通知、广播 | 可证明账物不符和证据接触 | 不知死亡执行者/Y设计者 |
| NC-007 | C007-SC01/02 | 克罗斯、哈珀 | 参数切片、监控、维护令牌、剂量计派生摘要、保障状态 | 可推断共同指纹和持证人被外部状态约束 | 不知最终触发/涂鸦实现/家属细节 |
| NC-008 | C008-SC01/02 | Y、林岚；Y可靠但主动回避创伤记忆 | 当前终端、通联/保障告警、跨域故障、结构传感 | Y知当前目标与审计匣/信标位置；林岚作概率推断 | 不直述 Y 真名/家属身份/完整履历；不全知核系统内部；俄方只在发射前装订阶段 |
| NC-009 | C009-SC01/02/03 | 哈珀、维斯、林岚 | 现场物件、渐进结构告警、清洗回执、公开托管 | 各自只判断可见因果并区分结构链/镜阵链 | 不确认 Y 生死、教派全部节点；不写空气冲击波 |
| NC-010 | C010 | 沈砚秋；可靠但考古重建受限 | 层位、剂量计外壳、信标、日志、地球审计匣/巡视器晶片档案 | 可验证来源、回读受控线索并列多假说 | 不解出载荷、不确认接收者/Y存活；胁迫不得抹去主动责任 |

通用契约：第三人称、过去时、近距离限知；场景分隔才换 POV。任何“她意识到/他知道”必须能回溯至上表知识源。日志和宣言属于有立场材料，不能自动等同正史。

## Lore admission

| Lore ID | Class | Available to POV | Reader relevance / dramatic use | Allowed | Status |
| --- | --- | --- | --- | --- | --- |
| LORE-001 | scene_available | 哈珀、米娅 | 集团控制月面网关/主中继/商业路由和清洗层，但独立低速健康遥测、载波/帧头日志、本地缓存留下证据面 | C001/C004/C007 | control frozen; field details verification_needed |
| LORE-002 | deep_lore→scene_available | 林岚、维斯 | 登记物体管辖、发射责任、安全区、保密仲裁/融资介入、包销及数据接口叠出事实控制；改变合同争议 | C002/C003/C009 | researched; wording_check_at_packet |
| LORE-003 | scene_available | 林岚、证人 | 氦-3经济不确定性解释为何账目可被融资叙事遮蔽 | C002/C006，仅随审计冲突进入 | verification_needed |
| LORE-004 | deep_lore→reader_relevant | 哈珀、克罗斯 | 双用途物流/质量驱动及轨道重定向网络出售窗口、库存、轨道证明和授权接口；小时至数日且供应链可侦测 | C004/C005/C007 | researched baseline; fictional performance verification_needed |
| LORE-005 | scene_available | 维斯、Y、克罗斯 | 后量子迁移兼容层与供应链谱系因集团锁定和 Y 多次维护跨二十年；集中认证形成共同外围故障域 | C003/C007/C008 | researched baseline; fictional extrapolation |
| LORE-006 | scene_available | 哈珀、沈 | `MD=3204m/TVD=468m`；既有裂隙+热循环/施工扰动→主动支护/冷却失效→局部剥落→串珠天窗/舱段级联；镜阵灭证是独立并发链 | C004/C008/C009/C010 | causal order frozen; rate verification_needed |
| LORE-007 | scene_available | 沈 | 工业/法证考古如何鉴真日志，决定是否公开 | C010 | verification_needed |
| LORE-008 | deep_lore | 作者侧 | Y完整二十年部署史仅供一致性，不得成为操作性教程 | 不直接入正文；C010只给伦理/来源摘要 | restricted |

## Object custody chain

| Object ID | Created / first holder | Intermediate custody | C009 state | C010 use |
| --- | --- | --- | --- | --- |
| obj-dosimeter-shard | C001 哈珀把本地缓存校验片写入个人剂量计并持有 | C004 随私人装备保存；C007 只发送派生摘要，原件仍归哈珀 | C009 扣到审计匣；气闸处外壳留在撤离廊，存储芯随匣带出并进入跨国取证库 | 沈原位发掘外壳，以序列号匹配地球审计匣内存储芯 |
| obj-rover-packet | C004 林岚把原始离线晶片封入审计局双人库，自持纸哈希/派生频谱 | C006/C007 仅用派生材料互证，原始晶片不出库 | C009 发布由库内原件生成的签名镜像，原件仍在双人库 | 以登记链和镜像参与鉴真，不是月面出土物 |
| obj-audit-box | C008 Y 在只读终端写入实体匣 | C009 哈珀从终端坞取走并带出 | 交跨国取证托管；内含剂量计存储芯和通联/保障签名摘要 | 原件仍在地球；沈使用公开镜像交叉验证 |
| obj-beacon | C008 Y 把小型信标留在维护端，含第二路审计摘要 | C009 哈珀收到载波但无法折返 | 随 Y 所在封闭段列为遗失/不可达 | 沈在维护端原位发掘；信号继续发送，载荷未知 |

## Tactical action activation

| Action ID | Scene | Objective / constraints | Required conservation | Safety boundary | Status |
| --- | --- | --- | --- | --- | --- |
| TA-001 | C008-SC01 | Y 从维护舱到只读审计端，生成审计匣并把信标留在维护端；门禁逐段撤销 | 位置、氧时、通行权、伤情、obj-audit-box/obj-beacon 状态 | 不写绕过门禁、恶意代码或核接口步骤 | planned |
| TA-002 | C009-SC01 | 哈珀取审计匣并撤离；剂量计壳/芯分离；信标和Y留在封闭段 | 人员名单、路线格、氧时、剥落/天窗区、四件物证、Y失踪节点 | 不写破坏方法；无空气冲击波 | planned |

## Promise status at planned ending

- 必须 `paid`：HK-001 至 HK-007；CL-001 至 CL-006、CL-008；BL-001 至 BL-007；Y 双重身份及受控线索回读。
- 必须 `intentionally_open`：HK-008、CL-007、Y 肉身生死、自治信托控制者。
- 不允许 overdue mandatory promise；若章节返修改变任一窗口，须同步改本 ledger 并令下游 packet stale。
