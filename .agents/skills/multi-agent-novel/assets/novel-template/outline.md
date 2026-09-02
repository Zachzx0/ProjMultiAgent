---
schema_version: 2
outline_version: 1
status: draft
# status: draft | in_review | revise | agent_approved | approved
based_on_requirements_hash: "sha256:{{hash}}"
approved_by: null
approved_at: null
planning_mode: "{{planning-mode}}"
detailed_horizon_chapters: {{planning-horizon}}
story_ledger_path: outline/story-ledger.md
---

# 《{{书名}}》总纲

## 故事承诺

- 一句话梗概：{{内容}}
- 核心主题：{{内容}}
- 读者承诺：{{内容}}
- 主要冲突：{{内容}}
- 结局方向：{{内容}}

## 世界规则与不可破坏事实

| ID | 规则/事实 | 限制 | 叙事用途 | 首次验证章 |
| --- | --- | --- | --- | --- |
| W01 | {{内容}} | {{代价或边界}} | {{用途}} | V01-S01-C001 |

## 主要人物与弧光

| 人物 ID | 显示名 | 欲望/外显目标 | 隐藏目标或恐惧 | 起点 → 终点 | 信息边界 |
| --- | --- | --- | --- | --- | --- |
| char-a | {{姓名}} | {{内容}} | {{内容}} | {{变化}} | {{知道/不知道}} |

## 人物关系

| A | B | 初始关系 | 张力/秘密 | 关键变化章 | 最终关系 |
| --- | --- | --- | --- | --- | --- |
| char-a | char-b | {{内容}} | {{内容}} | V01-S02-C010 | {{内容}} |

```mermaid
graph LR
    A[角色 A] -->|表面合作 / 隐瞒真相| B[角色 B]
    B -->|追查 / 逐步信任| A
    C[组织 C] -->|施压| A
```

## 分卷与阶段总览

| 卷 | 阶段/幕 | 核心问题 | 开场状态 | 不可逆转折 | 阶段结果 | 覆盖章节 |
| --- | --- | --- | --- | --- | --- | --- |
| V01 | S01 建立 | {{问题}} | {{状态}} | {{转折}} | {{结果}} | C001–C010 |

> `rolling_wave` 模式只把当前详细窗口内的章节冻结到可派发程度；远端章节保留稳定目标、转折、结局方向与必须兑现承诺。

## 章节大纲

### V01-S01-C001《{{章名}}》

- POV / 时间 / 地点：{{人物}} / {{时间锚点}} / {{地点}}
- 参与人物：{{人物 ID}}
- 章目标：{{本章必须改变什么}}
- 开场状态：{{人物、环境、物件和在途事件}}
- 阻力与代价：{{内容}}
- 节拍：
  1. `B01` 触发：{{内容}}
  2. `B02` 行动与反应：{{内容}}
  3. `B03` 发现/选择：{{内容}}
  4. `B04` 转折与结果：{{内容}}
- 结尾状态：{{人物、关系、环境、物件、信息发生的变化}}
- 伏笔 / 回收：{{ID 与内容}}
- 下一章依赖：{{内容}}
- Active modules：{{hook_payoff / belief_matrix / epoch_transition / tactical_action / mystery_lifecycle / consequence_echo / narrative_contract / lore_admission，或“无”}}
- Scene change vector：{{goal/risk/knowledge/belief/relationship/emotion/resource/position/promise 的进入→退出}}

## 关键互动时序图

```mermaid
sequenceDiagram
    participant A as 角色 A
    participant B as 角色 B
    participant C as 组织 C
    A->>B: 提出表面请求
    B-->>A: 隐瞒关键信息
    C->>A: 施加外部压力
    A->>B: 作出不可逆选择
    Note over A,B: 关系与信息边界在此改变
```

## 事件因果与内容推进流程图

```mermaid
flowchart TD
    E1[诱因事件] --> E2{主角是否行动}
    E2 -->|行动| E3[获得线索并付出代价]
    E2 -->|拒绝| E4[外部压力升级]
    E4 --> E3
    E3 --> E5[中段真相]
    E5 --> E6{关键选择}
    E6 -->|坚持旧目标| E7[失败路径]
    E6 -->|接受新认知| E8[高潮路径]
    E7 --> E8
    E8 --> E9[结局与余波]
```

## 世界、人物与线索脑图

```mermaid
mindmap
  root((【书名】))
    世界
      核心规则
      关键地点
      阵营
    人物
      主角
        外显目标
        隐藏恐惧
      对手
        目标
        资源
    剧情
      主线
      支线
      伏笔与回收
    主题
      核心命题
      对照关系
```

## 事件推进与依赖

| 事件 ID | 触发原因 | 事件 | 直接后果 | 不可逆影响 | 依赖/被依赖 | 章节 |
| --- | --- | --- | --- | --- | --- | --- |
| E001 | {{原因}} | {{事件}} | {{后果}} | {{影响}} | → E002 | V01-S01-C001 |

## 连续性种子

- 时间锚点：{{内容}}
- 地点与距离：{{内容}}
- 物件初始状态：{{内容}}
- 伤病/资源：{{内容}}
- 秘密与知情人：{{内容}}
- 必回收伏笔：{{内容}}
- 禁改事实：{{内容}}

## 大纲审核摘要

- 审核报告：{{reviews/outline.r01.md}}
- 结论：{{pass / revise / reject / escalate}}
- 冻结版本与哈希：{{outline_version / hash}}
