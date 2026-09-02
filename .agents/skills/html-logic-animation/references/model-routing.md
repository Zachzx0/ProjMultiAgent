# 动态模型路由

## 唯一合法的有效级别

本 Skill 把用户定义的量化区间 [0,3) 严格解释为三个离散有效级别：

- 0：用户最初选择的基础模型；
- 1：从基础模型提高一档；
- 2：本次任务允许使用的顶端档。

角色声明中的“逻辑分析 Agent（3 级别模型）”是一个原始质量请求，不是合法的有效级别。解析后必须得到：

    requested_level: 3
    effective_level: 2
    capped: true
    clamp_reason: SATURATED_TO_TOP

不要把区间改写成 0..3（含 3），也不要为了保留数字 3 而虚构第四档。

## 动态阶梯

每次运行建立一个从用户原始基础模型开始、最多三项的 model_ladder。不得按模型名称、版本号、价格或上下文窗口自行猜测能力顺序。

    model_ladder[0] = 用户原始基础模型
    model_ladder[1] = 用户确认或运行时可靠提供的下一档模型
    model_ladder[2] = 用户确认或运行时可靠提供的顶端模型

如果基础模型之上只有一个模型，阶梯可写为 [base, top]；如果基础模型已经是顶端，阶梯只含 [base]。实际模型的解析公式为：

    normalized = min(max(requested_level, 0), 2)
    resolved_index = min(normalized, len(model_ladder) - 1)
    resolved_model = model_ladder[resolved_index]

top 是 requested_level >= 2 的语义别名；为了兼容用户原始角色清单，逻辑分析的 requested_level 保留为 3，再按上述规则饱和。

当客户端提供多于三种可调用模型时，阶梯仍只有三个语义位置：基础、下一档、顶端。若“下一档”或“顶端”的能力顺序没有权威运行时信息，要求用户提供有序列表；不要擅自比较不同模型系列。用户已经明确给出阶梯或要求沿确认过的默认阶梯直接开始时，无需重复确认。

## 基础模型来源

按以下顺序解析：

1. 用户在当前请求中明确指定的基础模型；
2. 当前任务运行时明确暴露的所选模型；
3. 同一可恢复运行的 manifest 中已经确认的原始基础模型；
4. 无法可靠获知时，用一个合并问题询问基础模型和有序阶梯。

不能把总控实际运行的模型反过来当作新的基础模型。所有叶子角色始终相对于同一个 original_base_model 解析，禁止“总控 +1 后，分析 Agent 再相对总控 +2”这种累计升级。

## 角色映射

| 角色族 | requested_level | effective_level | 标准原因 |
| --- | ---: | ---: | --- |
| html_animation_director | 1 | 1 | DIRECTOR_UPSHIFT |
| 所有类型化逻辑分析 Agent | 3 | 2 | SATURATED_TO_TOP |
| 2D/3D 绘制执行 Agent | 1 | 1 | EXECUTOR_UPSHIFT |
| 逻辑、视觉和集成验证 Agent | 2 | 2 | VALIDATOR_TOP |

示例阶梯为 [Base, Higher, Top] 时：

| 角色 | 实际模型 |
| --- | --- |
| 总控、2D 执行、3D 执行 | Higher |
| 所有逻辑分析、所有验证 | Top |

阶梯为 [Base, Top] 时，所有 requested_level >= 1 的角色都解析为 Top，并分别记录 TOP_REACHED。阶梯仅为 [Top] 时，所有角色都使用 Top；这不是失败，但 capped 必须为 true。

## 启动协议

主线程在首个 Agent 前只做模型解析和必要输入确认，然后：

1. 在 run manifest 写入 original_base_model、model_ladder 和每个角色的解析结果；
2. 用解析后的显式模型启动 html_animation_director；显式 model override 时使用 fork_turns: "none" 或有限最近轮次，不使用 full-history，并把完整自包含 task packet 作为初始消息传入；
3. 把完整阶梯传给总控；
4. 总控在每个叶子任务包中再次写入 requested_level、effective_level 和 resolved_model，但不得重新排序或重新确定基础模型。

自定义 Agent 配置不应固定具体模型，因为固定值会破坏动态阶梯。若调度工具不能覆盖模型：

- 优先使用已确认的同档替代；
- 没有替代时暂停受影响角色；
- 可由主线程临时代行时记录 level_guarantee: unavailable 和 execution_mode: fallback；
- 不得把继承父模型描述为已经完成了模型升级。

推理强度与模型档位是独立字段。提高 reasoning effort 不能冒充更高 effective_level。

## 审计记录

每个 Agent 实例至少记录：

    task_id: DRAW-LC001-2D-01
    role: html_animation_2d_executor
    original_base_model: <model>
    model_ladder:
      - <base>
      - <higher>
      - <top>
    requested_level: 1
    effective_level: 1
    resolved_model: <higher>
    capped: false
    clamp_reason: null
    level_guarantee: exact

clamp_reason 使用稳定枚举：

- SATURATED_TO_TOP：原始请求超出 [0,3)；
- TOP_REACHED：阶梯长度不足或已经位于顶端；
- MODEL_UNAVAILABLE：运行过程中已确认模型暂时不可调用；
- LEVEL_OVERRIDE_UNAVAILABLE：调度运行时无法显式设置模型。

任何回退都进入最终报告；不得静默改变模型、角色或任务范围。
