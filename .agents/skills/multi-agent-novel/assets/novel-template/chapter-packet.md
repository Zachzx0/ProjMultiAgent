---
schema_version: 2
packet_id: PKT-{{chapter-id}}-v001
chapter_id: "{{chapter-id}}"
outline_version: 1
packet_version: 1
status: frozen
input_hash: "sha256:{{hash}}"
pov_character: "{{character-id}}"
time_anchor: "{{时间锚点}}"
locations: ["{{location-id}}"]
assigned_roles: [environment, character, dialogue]
active_modules: []
prose_owners:
  B01: environment
lane_modes:
  environment: prose
  character: constraints
  dialogue: fragments
contract_hash: "sha256:{{hash}}"
review_level: {{review-level}}
---

# {{chapter-id}}《{{章名}}》任务包

## 章节契约

- 阶段位置：{{卷 / 阶段 / 本章作用}}
- 字数范围：{{下限}}–{{上限}}
- POV / 时态 / 叙述距离：{{内容}}
- 语气与节奏：{{内容}}
- 开场状态：{{内容}}
- 结尾必须达到：{{内容}}
- 必须发生：{{内容}}
- 禁止偏离：{{内容}}
- Scene change vector：{{进入值 → 退出值}}
- 章际 hook/payoff：{{hook ID、open question、兑现窗口；未激活则写“无”}}

## 前情与信息边界

- 上一章刚发生：{{内容}}
- 未解决冲突/在途事件：{{内容}}

| 人物 | 刚刚做了什么 | 此刻知道 | 此刻不知道/误解 | 身体与情绪状态 |
| --- | --- | --- | --- | --- |
| {{人物 ID}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} |

## 场景与可见环境

### SC01 {{场景名}}

- 时间 / 地点 / 持续时间：{{内容}}
- POV 可见范围与遮挡：{{内容}}
- 光线 / 天气 / 温度：{{内容}}
- 声音 / 气味 / 触感：{{内容}}
- 空间边界、入口、出口、路径：{{内容}}
- 自然与人造环境：{{内容}}

| 类别 | 名称/ID | 位置与状态 | 必须出现？ | 可交互方式/叙事用途 |
| --- | --- | --- | --- | --- |
| 动物 | {{内容或“无”}} | {{内容}} | 是/否 | {{内容}} |
| 植物 | {{内容或“无”}} | {{内容}} | 是/否 | {{内容}} |
| 其他活物 | {{内容或“无”}} | {{内容}} | 是/否 | {{内容}} |
| 死物/器具 | {{内容}} | {{内容}} | 是/否 | {{内容}} |

> 环境写手只能使用此处已有物件；会改变剧情的新增物件先作为提案返回。

## 角色动作与目的

| 人物 | 进入位置 | 当前动作 | 表面目的 | 深层目的 | 阻力/策略 | 表情与外显 | 离开位置 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| {{人物 ID}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} |

## 对白导演说明

| 对话 ID | 说话人/对象 | 表面目的 | 潜台词 | 必须传达 | 不得泄露 | 语气/口癖 | 转折结果 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D01 | {{人物}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} | {{内容}} |

## 叙述契约

- Person / tense / distance：{{内容}}
- Reliability：{{reliable / unreliable / unknown / constrained}}
- Knowledge source：{{观察 / 记忆 / 转述 / 档案 / 推测}}
- Allowed inference / 禁止越权：{{内容}}
- 允许切换及显式标记：{{内容或“无”}}

## 节拍与分工

| 节拍 ID | 触发 → 行动 → 反应/结果 | Prose owner | 支持角色/lane | 依赖 | 验收点 |
| --- | --- | --- | --- | --- | --- |
| B01 | {{内容}} | environment | character:constraints | {{无或 ID}} | {{内容}} |
| B02 | {{内容}} | chapter_integrator | dialogue:fragments | B01 | {{内容}} |

## 正史、伏笔与边界

- 必须引用的正史事实：{{fact-id 列表}}
- 本章可推进的伏笔：{{foreshadow-id 列表}}
- 本章必须回收：{{内容或“无”}}
- 时间预算与移动限制：{{内容}}
- 内容/合规边界：{{内容}}
- 审核等级与通过标准：{{内容}}
- Active modules 与 ledger IDs：{{内容或“无”}}
- Belief / mystery / epoch / tactical / consequence 字段：{{仅填激活模块}}

## 写手交付

每位写手按 `lane_mode` 提交约束、片段或所负责节拍的正文；新增/使用事实；时间、位置、物件、知识、情绪、关系和伏笔变化；无法满足处；建议但未写入的提案。并行写手只写独占 research proposal，不更新共享 sources。
