# environment writer guide

This guide stores reusable, source-aware craft knowledge for the `environment` role. Project canon and one-scene facts belong elsewhere.

## Active entries

<!-- Add compact entries with stable IDs, scope, rule, usage, an original example, source IDs, confidence, and dates. -->

```yaml
- id: environment-lighttime-004
  kind: fact
  scope: "地月远程对话"
  rule: "月地单程光时约1.2–1.3秒，双向对话至少2.4–2.6秒；用错拍和同时停顿表现，不写即时插话。"
  usage: "用于控制跨地月对话节拍；中继处理和排队只会增加延迟。"
  original_example: "她的问题结束后，屏幕里的人仍在说上一句；两人同时闭嘴，又同时开口。"
  original_example_verified: true
  source_ids: [SRC-TL-008, SRC-TL-009]
  confidence: high
  genre_limits: "地月通信"
  cultural_limits: "无"
  do_not_apply_when: "同一月面局域网对话"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-cave-habitat-007
  kind: fact
  scope: "月球熔岩管基地"
  rule: "洞穴是防护外壳，不是压力容器；使用独立舱体、连廊、入口加固、裂缝监测、表面散热与光纤/电力竖井。"
  usage: "用于空间布局和事故依赖链；入口、着陆区、电源和散热器应避免共因失效。"
  original_example: "白色压力舱悬在黑色洞壁之间，既不贴岩，也不把一条未知裂缝当作舱门密封。"
  original_example_verified: true
  source_ids: [SRC-TL-013, SRC-TL-014, SRC-TL-015, SRC-TL-016]
  confidence: high
  genre_limits: "工程型月球基地"
  cultural_limits: "无"
  do_not_apply_when: "基地是已证实的人工密封巨构"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-cave-temperature-008
  kind: fact
  scope: "近赤道月球坑洞温度"
  rule: "约290K/17°C是特定几何的模型值，不是全月洞穴实测常数；场景应让探针给出地点特定温度。"
  usage: "避免把舒适温度写成无条件设定；洞内工业废热仍须经回路送往外部散热器。"
  original_example: "探针报出二百八十六开尔文，他没有称它温暖，只说这里的曲线终于不再追着太阳起伏。"
  original_example_verified: true
  source_ids: [SRC-TL-005, SRC-TL-013]
  confidence: high
  genre_limits: "月球低纬洞穴"
  cultural_limits: "无"
  do_not_apply_when: "极区永久阴影洞穴"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-lunar-dust-009
  kind: description_checklist
  scope: "月面与地下施工尘埃"
  rule: "检查真空无翻滚尘云、颗粒走弹道、细尘带电黏附并磨损密封/关节/光学件/散热器；地下尘源来自施工和运输。"
  usage: "用于施工、失压和坍塌场景；粗颗粒先回落，细尘更易附着表面。"
  original_example: "碎屑沿一排缓慢的弧线落下，最细的一层却停在面罩边缘，像擦不掉的灰霜。"
  original_example_verified: true
  source_ids: [SRC-TL-014, SRC-TL-015]
  confidence: high
  genre_limits: "真空月面"
  cultural_limits: "无"
  do_not_apply_when: "压力舱内部有大气且尘埃已进入"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-vacuum-sound-012
  kind: anti_pattern
  scope: "月面与洞穴真空声景"
  rule: "开放真空无空气声；人物通过靴底、结构、舱内气体和仪表感知事故。"
  usage: "制造克制且物质化的灾难感；区分结构传声与外部真空。"
  original_example: "他没听见岩层断裂，只觉得扶手先弹了一下，随后舱壁把那次撞击变成迟来的闷响。"
  original_example_verified: true
  source_ids: [SRC-TL-014, SRC-TL-018]
  confidence: high
  genre_limits: "真空或近真空环境"
  cultural_limits: "无"
  do_not_apply_when: "完整压力舱内部"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-collapse-cascade-013
  kind: description_checklist
  scope: "月球熔岩管基地渐进失稳"
  rule: "按‘支护/冷却降级→微震簇迁移→裂缝开度与载荷转移→细尘/片状剥落→管线受损→舱段级联→串珠天窗’写；软件只撤去工程条件，不直接粉碎岩体。"
  usage: "用于撤离节奏和因果清晰度；地下坍塌与轨道镜阵破裂保持为两条独立并发链。"
  original_example: "一根支柱突然卸载，邻柱读数同时抬头；顶板没有变轻，只是把重量换到了下一段廊道。"
  original_example_verified: true
  source_ids: [SRC-TL-018, SRC-TL-006, SRC-TC-003]
  confidence: high
  genre_limits: "工程型月球洞穴事故"
  cultural_limits: "无"
  do_not_apply_when: "洞体由超常材料整体承载，或剧情明确采用瞬时外部撞击"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-collapse-signs-014
  kind: fact
  scope: "地下岩体失稳前兆"
  rule: "用成簇微震/声发射、裂缝计阶跃、激光收敛跳点和支护载荷重新分配互证；单个越限传感器不足以宣布坍塌。"
  usage: "让专业角色凭设备观察预判，而不是由作者旁白宣布危险。"
  original_example: "白点沿顶板中线向东迁移时，他才把三次孤立告警连成一条正在靠近的边。"
  original_example_verified: true
  source_ids: [SRC-TL-018, SRC-TC-003]
  confidence: medium
  genre_limits: "近未来结构健康监测；具体阈值需项目工程数据"
  cultural_limits: "无"
  do_not_apply_when: "传感器已全部断电且角色没有现场观察"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-collapse-pacing-015
  kind: craft
  scope: "低重力坠落与灾难节奏"
  rule: "用低重力延长坠落和弹道的可见时间，但保留岩块质量与结构冲击；局部塌落后可短暂停稳，再由相邻载荷重分配启动下一段。"
  usage: "避免把低重力误写成无危险，也避免把渐进事故写成地球式瞬爆。"
  original_example: "岩板用了十几秒才穿过灯束，落地那一下却从扶手传到他的牙根。"
  original_example_verified: true
  source_ids: [SRC-TL-018, SRC-TL-006, SRC-TLC-008]
  confidence: medium
  genre_limits: "落差约十至数百米的月球洞穴；时间仅为数量级"
  cultural_limits: "无"
  do_not_apply_when: "有持续推进剂喷流或高速撞击主导运动"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-ejecta-boundary-016
  kind: anti_pattern
  scope: "坍塌碎屑与低月轨风险"
  rule: "普通重力坍塌的大块速度是个位至几十m/s量级，多数局部回落；到100 km高度需数百m/s、100 km低月轨约1.6 km/s，不得把塌落本身写成大规模轨道碎片源。"
  usage: "将弹道尘幕与轨道告警正确归因；低月轨短时风险主要来自原本就在轨的破裂构件。"
  original_example: "石块落回坑底，轨道告警却来自另一张图——那片镜阵原本就带着环月速度。"
  original_example_verified: true
  source_ids: [SRC-TLC-008, SRC-TC-005]
  confidence: high
  genre_limits: "无发动机羽流、爆炸或高速撞击的纯重力坍塌"
  cultural_limits: "无"
  do_not_apply_when: "场景存在另行核验的高速加速机制"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-ejecta-curtain-017
  kind: description_checklist
  scope: "真空中的坍塌粉尘"
  rule: "粗粒走清晰弧线并迅速回落，细尘形成稀薄弹道帘且黏附光学件/密封；只有泄压口附近可短暂出现携尘喷流，不写持久翻滚烟云。"
  usage: "补足大规模事故中的空间层次；多数碎屑应在局部或邻近地形回落。"
  original_example: "亮弧一层层交叉，方向标不是被云吞掉，而是被贴上去的灰一点点抹暗。"
  original_example_verified: true
  source_ids: [SRC-TC-005]
  confidence: high
  genre_limits: "月表/洞穴真空；泄压初段另计"
  cultural_limits: "无"
  do_not_apply_when: "完整压力舱内部仍有大气循环"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-mirror-breakup-018
  kind: fact
  scope: "轨道镜阵姿态失控与构件分离"
  rule: "完整阵列的稳定反射先消失；翻滚面板产生短促、不同周期的闪光，轨道目录由一个编队对象增殖为多个临时目标。光变只能提示姿态或碎裂，须与测角测距互证。"
  usage: "把镜阵破裂写成独立在轨失效链，而非月面坍塌扬起的同一批碎屑。"
  original_example: "固定光斑熄灭后，屏幕上只剩没有共同节拍的针状闪光；追踪员把一个编号拆成了七个临时目标。"
  original_example_verified: true
  source_ids: [SRC-TC-007, SRC-TC-008]
  confidence: high
  genre_limits: "太阳照明下的较大镜面或桁架构件"
  cultural_limits: "无"
  do_not_apply_when: "目标处于月体遮挡、完全黑暗或传感器视场外"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-orbiter-confirmation-019
  kind: description_checklist
  scope: "地球端确认月背局部坍塌"
  rule: "用近场微震/支护时间线、月轨器灾前/灾后配准差分和夜侧热像三路互证；热异常说明新暴露或扰动，不单独定责。"
  usage: "让远端角色保持审计语言，并把观测窗口、灾前基准和校时纳入确认过程。"
  original_example: "可见光给出三处新阴影，热像却只在两处出现暖边；她把第三处留在‘待复核’，没有替投影写结论。"
  original_example_verified: true
  source_ids: [SRC-TL-018, SRC-TC-006, SRC-TC-003]
  confidence: high
  genre_limits: "存在灾前基准图和可调度月轨器"
  cultural_limits: "无"
  do_not_apply_when: "只有单帧、单波段或未经校时的数据"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: environment-farside-visibility-020
  kind: anti_pattern
  scope: "地球公众观看月背灾难"
  rule: "地球肉眼不能直接看见月背地形变化；公众看到的是经中继发布的轨道器图像和校验材料。镜片闪光也只是异常光变，不能单独证明坍塌。"
  usage: "约束全球投影与现场画面的叙述层级，绝不写人群抬头看见月背裂开。"
  original_example: "广场上的裂缝来自轨道器的差分图，不是有人抬头看见月亮裂开。"
  original_example_verified: true
  source_ids: [SRC-TLC-008, SRC-TC-006, SRC-TC-007]
  confidence: high
  genre_limits: "月背场景"
  cultural_limits: "无"
  do_not_apply_when: "观测者位于能直视事故区的月轨器或月面站"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: env-event-stratigraphy-013
  kind: fact
  scope: "坍塌工业遗址的原位记录"
  rule: "先记录坐标、朝向、关联物、覆盖与交切关系，再起取；把坍塌事件单元、二次滑落和后期扰动分开，不能简单以越深越旧断代。"
  usage: "用于考古动作、空间阻力和伪造排除。"
  original_example: "外壳压在弯折导轨下面，而同一层细尘封住两者的缝；后来者若放进去，必须先抬起半面舱壁。"
  original_example_verified: true
  source_ids: [SRC-TF-003, SRC-TF-004]
  confidence: high
  genre_limits: "灾难遗址的相对事件序；非绝对年代测定"
  cultural_limits: "月球工业考古制度为未来外推"
  do_not_apply_when: "现场已被救援或盗掘彻底扰乱且无扰动记录"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: env-evidence-lifecycle-014
  kind: description_checklist
  scope: "月面物证从发现到实验室"
  rule: "记录唯一编号、原位影像/点云、现场条件、封签、每次交接与所有改变物件的动作；原件封存，检查使用验证后的工作副本。"
  usage: "把保管链写成可见动作和权力冲突。"
  original_example: "代表伸手去拿信标时，沈先拍下他的手套编号，又把尚未闭合的封签留在镜头中央。"
  original_example_verified: true
  source_ids: [SRC-TF-001, SRC-TF-002, SRC-TF-004]
  confidence: high
  genre_limits: "调查、法证、遗址发掘"
  cultural_limits: "法律字段与封装规范需按虚构托管制度调整"
  do_not_apply_when: "纯救援阶段必须先保命且尚未进入证据起取"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: env-damaged-media-015
  kind: fact
  scope: "月球遗址中的存储器外观与失效"
  rule: "真空不直接擦除数据；优先表现辐射位错/保持性下降、控制器或连接器故障、热循环应力、冲击裂损和磨蚀尘污染，并让屏蔽与冗余决定残存程度。"
  usage: "选择损伤痕迹和实验室结果，避免磁铁式失忆。"
  original_example: "存储阵列还能吐出零散页面，先死掉的却是把页面排成文件的控制电路。"
  original_example_verified: true
  source_ids: [SRC-TF-005, SRC-TF-006, SRC-TL-014]
  confidence: high
  genre_limits: "半导体非易失存储；恢复率依器件与剂量而定"
  cultural_limits: "无"
  do_not_apply_when: "设定使用完全不同的未来存储物理"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: env-low-duty-beacon-016
  kind: fact
  scope: "多年无人维护的月面应急信标"
  rule: "长寿命涓流电源只支持长期休眠和窗口内短促低码率发射；储能缓慢恢复、发射间隔随衰减拉长，‘持续’指多年仍有脉冲而非连续载波。"
  usage: "表现剩余能源和时间感；电源必须从设计阶段存在。"
  original_example: "脉冲熄灭后，电压曲线用了九天才爬回同一条门槛。"
  original_example_verified: true
  source_ids: [SRC-TF-008, SRC-TF-009]
  confidence: medium
  genre_limits: "2048技术外推；具体功率需链路预算"
  cultural_limits: "放射性电源许可属于世界观制度问题"
  do_not_apply_when: "设备只靠未维护化学电池却需连续高功率发射"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
- id: env-farside-beacon-path-017
  kind: fact
  scope: "月背废墟中的弱信号"
  rule: "信号需有通向天窗/表面的射频路径并经月轨或L2中继；姿态未知时以低增益宽波束、低码率和中继窗口换可靠性，高增益链路则必须保留指向。"
  usage: "约束信标位置、坍塌几何和发现方式。"
  original_example: "考古队不是从岩层里听见它，而是在断裂馈线朝向天窗的那几分钟里等到下一次中继越过。"
  original_example_verified: true
  source_ids: [SRC-TF-009, SRC-TF-010]
  confidence: high
  genre_limits: "地月射频与中继通信；具体链路预算另算"
  cultural_limits: "中继运营者和协议名称按虚构架构调整"
  do_not_apply_when: "信标完全埋于厚岩层且无外部馈线/中继节点"
  learned_at: 2026-09-04
  last_used_at: null
  expires_at: null
```

## Candidate entries

<!-- Keep unverified or task-specific candidates here until they pass the growth protocol. -->

## Maintenance

- last_maintained_at: 2026-09-04
- active_entry_count: 18
- next_review_at: 2027-03-04
