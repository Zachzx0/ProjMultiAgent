---
schema_version: 2
artifact_type: integration_manifest
manifest_id: INT-V01-S02-C004-r01
run_id: RUN-20260903-bcf665c9
task_key: V01-S02-C004.integration.r01
role: chapter_integrator
chapter_id: V01-S02-C004
packet_id: PKT-V01-S02-C004-v001
packet_hash: "sha256:d3428dffb7e14b939efbce076cb5d1b2899d5e84072b04b91d2e46c459622138"
contract_hash: "sha256:7216562389ca684e6d6e01756895c18e1a498ab8a2562b7cb08cb1a772575607"
input_hash: "sha256:8385dd60c59e7391a132ac951c48420dee892bbc731a19c147ac84ebed5ab6d0"
revision: r01
integrated_draft: work/V01-S02-C004/integrated.r01.md
integrated_hash: "sha256:ef1d312e8df1eb991f0b6afadd4c64fd128322f4f861919b12eb08241279345c"
selected_roles: [environment]
source_artifacts:
  environment:
    path: work/V01-S02-C004/environment.r00.md
    hash: "sha256:007812daa294c8931f98d1cb55ee39eab89a8e44d3e05c5d7779532d1a48d945"
    lane_mode: prose
    input_artifacts:
      canon/world.md: "sha256:de8878b2719926cee8d134360cf6c44e2922f8baa76c7c774a75bceb0b692286"
      canon/timeline.md: "sha256:95d1150641a8fc18dbb6c58186d3609d54c9f47affa1e3653d42f35f283818ec"
      canon/continuity-ledger.md: "sha256:785040cdd5868704686e8cb0859da8b006ac4398b4160f7c8dafd412df588d4b"
      canon/characters/core-cast.md: "sha256:b4c41da95e16f4bf1466d59dac6fe1d362dc3c4a40e44d2d66d692a0438eda41"
      guides/environment/guide.md: "sha256:8fea3b4f3b4baab7b6b44cc4522504de5e98c823f56bc1c4a358561baa527963"
      research/notes/TECH-LUNAR-001.md: "sha256:3f737ea5dd0c92ebb428d8aec8375fb93ac37144864270604c0bd1e4aba03322"
      research/notes/TECH-COLLAPSE-001.md: "sha256:3160aae14892b85824bafd7e3723a7e976d7e3fa41a3a658279741a59a2cd260"
      research/notes/TECH-LAW-CYBER-001.md: "sha256:b40519fb892aa4334730d8e495800643081ab7ade9bcf2fe9724e67ade202f3a"
prose_owners: {B01: environment, B02: chapter_integrator, B03: environment, B04: chapter_integrator}
covered_beats: [B01, B02, B03, B04]
body_han_count: 3720
status: produced
continuity_ready: true
---

# C004 整合清单

## 输入与来源核验

packet、environment及自有预写实值均已复核，与任务登记一致。唯一选定环境层status=validated、lane=prose，绑定同一packet/input/contract。自有预写辅助来源为 `work/V01-S02-C004/integrator-beats.r00.md`，SHA256 `ba079ecba20d5ac51cc1afebce9741cc821c8a037572e0c45b96599dd5685091`；不作为额外专职层计入source_artifacts。

## 来源映射与正文计数

| Beat | 唯一正文所有者 | 实际来源 | 汉字 | 处理 |
| --- | --- | --- | ---: | --- |
| B01 | environment | 已验证environment B01 | 930 | 原样接入2048末、2050、2051明示切片，止于演练通知 |
| B02 | chapter_integrator | 授权自有预写B02 | 973 | 原样承接2051通知；模拟网络、延迟通话、武器化推断与继续维护 |
| B03 | environment | 已验证environment B03 | 919 | 原样接入，前增独立场景分隔；参考谱仅支持施工类别关联，不能识别具体钻机 |
| B04 | chapter_integrator | 授权自有预写B04 | 898 | 承接批示；仅将“进一步调查”计数四字校正为六字；调查停止、保全继续、双人封库 |

正文合计3720汉字，符合3500–4000。仅统计beat标记之间的Unicode Han：`[\u3400-\u4DBF\u4E00-\u9FFF]`，排除frontmatter、章标题、beat标记、manifest。精确候选SHA256：`ef1d312e8df1eb991f0b6afadd4c64fd128322f4f861919b12eb08241279345c`。

## 候选事实与状态delta

以下未经本整合者批准为canon，需两级独立审校后由导演提交。

- 事实/空间：斜孔MD=3204m与TVD=468m分开，均不冒充各段顶板厚度；独立压力舱进场，天然洞壁不承压。既有裂隙随工况累积损伤，2051支护/冷却成为永久运行条件；局部热扰动来自设备，不是整洞昼夜暴晒。物流、轨道修正、供能/散热具有外部痕迹。认证把门禁与维护合格绑在一起。
- 时间：SC01依次2048末、2050、2051；B02延续2051。独立分隔后SC02为2052初审计局数据室，B03/B04连续。
- 哈珀知识：现场工程记录及模拟材料暴露质量驱动物流、拖船、镜阵/传感与异地目标授权的网络连接；“达摩克利斯”命名有授权/重定向材料支撑，能够推断武器化但不知道客户。维斯只以可闻通话出现，不切其内心。演练不是实际攻击，无性能或操作参数。
- 哈珀情绪/选择：反复复查、疲惫及术语回避加重；提出用途边界，最终留待确认而继续维护，未对外公开或赎罪。剂量计一直亲持、有限校验片无能力扩张。
- 林岚知识：工作副本、接收记录、残包和参考谱仅支持施工类别的可能关联；不能识别特定钻机、发信者或武器轮廓。“月亮之血”不等于可信签名。
- 林岚选择：高层可见批示以防误判叫停追加追查；她澄清保全范围后按既有权限继续保管。暂停明确未被登记为排除异常。
- 物件守恒：obj-rover-packet为地面接收链移交的原始离线晶片，非月面机载硬件；B03登记待封区→B04两名保管人员核来源、交接、完整性摘要和封签→审计局双人库。林岚不带走晶片，仅持纸哈希、派生频谱、登记号；正文两次明确入库与其离开分离。
- 关系/伤势/死亡：无新增。Y未出现、未确认；维护通道警告保持作者侧。

## 活跃模块delta

- NC-004：third/past/close-limited；哈珀的知识来自现场、材料、通话；林岚来自残包、比对、批示。无两视角知识串线。
- EP-005：2042制度经认证谱系交接2048末建设，再到2050损伤、2051授权和2052初调查；C001原流未恢复，林岚未取得米娅截图/月面知识。
- HK-001/HK-003：部分兑现为具有物理载体与异地目标授权的双用途网络；参数验证、公开归责仍待后章。HK-002推进物料/维护依赖，账差未提前结清。
- BL-004 active：哈珀/读者由生存工程改判武器化，维斯仍称保险演练；林岚只知施工可能。BL-003身份仍unknown，符号不独证归属。
- CL-004 open/medium：内部警告、损坏/干扰、集团假旗仍为竞争假说，C006/C010待互证。CL-003只体现制度作用，未揭旧撤销链动机。
- CE-001 active：熄灯触发复查、用途问题被留在待确认、继续维护强化共谋代价；未免责。
- LORE-004/006：深度区别、压力舱、热控、支护和网络授权通过可见工程材料改变选择；实际功率/轨迹/毁伤、病毒、崩塌触发均不入文。
- 世界规则无新增，沿W-003/006/007/008/011。

## 丢弃、变形与未决

只将环境层、自有预写的正文节拍接入；来源元数据、候选delta及工作提示不入正文。加入第四章标题、四拍标记与B03前场景分隔；正文未扩大改写。层间推理冲突无，未解决占位无；发信者、客户、Y及旧链目的属于保留悬念。虚构界限由canon及总书前置说明承载。未改source、canon、state、reviews或正式章节。

## r01机械校对

导演授权新增 `work/V01-S02-C004/integrated.r01.md` 与 `work/V01-S02-C004/integration-manifest.r01.md`，作为packet原r00路径的版本增量；packet及契约不变。唯一正文变化是B04“她把‘进一步调查’四个字选中”的“四”改为“六”，其余正文逐字保留，仍3720汉字。r00及环境、自有拍原版全部保留，未改state/canon。新正文hash需重新绑定审计，旧稿审计不得替代。

## 下一动作

交novel_director，按上述精确hash送continuity_editor，随后review_editor等级6。continuity_ready仅代表输入完整可审，不代表自我批准。
