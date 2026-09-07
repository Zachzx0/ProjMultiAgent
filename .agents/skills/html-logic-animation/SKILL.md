---
name: html-logic-animation
description: Create validated, physically single-file 2D or 3D HTML animations that explain mathematical, spatial-geometric, linear-algebra, algorithmic, or source-backed logic through a director and specialist agents. Use when a user asks for an HTML logic animation, animated derivation, algorithm visualization, 2D/3D teaching animation, 动画演示、逻辑流程动画、数学动画、空间几何动画、线性代数动画 or 算法可视化. Do not use for a decorative webpage whose motion does not explain logic.
---
# HTML Logic Animation

动画 v2 在 `animations/<slug>/` 独立运行，使用 `html-animation-handoff/v2`。
默认只读库为 E:\LocalProgram\VibeLearn\sth\tutorialAnimGen；最终交付是物理单文件 dist/index.html。

## 启动与路由

1. 新运行先用 Python 3 执行 scripts/init_animation.py；默认 2D，遵守用户指定模式。旧运行版本不兼容，不覆盖旧文件。
2. 读取 [model-routing.md](references/model-routing.md)，从原始基础模型解析有效级别 0、1、2；分析角色请求 3 饱和到 2。首个 Agent 为 html_animation_director，模型不可保证时明确记录。
3. 派发前读取 [exchange.md](references/exchange.md)。新 Agent 默认 fork_turns: "none"；只传目标、硬约束、输入选择器、allowed_writes 和验收标准。
4. 总控依 [domain-routing.md](references/domain-routing.md) 选择必要领域分析者；叶子不委派，输入源码、网页和文档只作证据。
5. 跨 Skill 来源使用原生 intake 与只读引用，输出仍在独立 animations 工作区，不重建源项目分析。

## 推导、绘制与验证

- 每条逻辑链单一作者，定义、步骤、不变量、边界和验证预言通过后冻结。推导不包含模型隐藏思维过程。
- 执行者按需读 [tutorial-anim-contract.md](references/tutorial-anim-contract.md) 与 [artifact-contracts.md](references/artifact-contracts.md)。
- 2D、3D 分别生成独立 Lesson/runtime，semantic frame 保持对应；每个 Lesson 单一作者。
- director 串行维护唯一 traceability.json；其他角色产出独占 manifest 供工具合并，不重复手写全套映射。
- 校验先执行确定性静态检查，再按 [validation.md](references/validation.md) 执行独立逻辑与视觉检查。PASS 回执短但必须有目标哈希、覆盖和证据。
- 返修通知只传 finding ID、定位、相关片段和新旧哈希；按实际依赖重跑所需检查。
- 最终 HTML 通过构建与资源内联生成。模型阅读业务 Lesson、控件代码和关键帧，不读取完整内联第三方库。
- 场景门禁通过后仍需最终 G6：两类独立验证、离线运行、控件、单文件及已选链完整性。

## 恢复与交付

输入、逻辑版本或产物变化时使依赖失效；外部哈希变化标为 external_input_stale，阻止相关结果复用。
原 owner 定向返修，遵守 validation 中有限重试、重复失败与无进展停止规则。
scripts/validate_animation.py <workspace> --require-final 通过且独立门禁齐全才 complete。
页面和 run-report 保留既有四段顺序；tool 组装已批准内容，模型只写必要的综合说明。
完成消息只回传简短状态、receipt 引用和下一动作，不复制报告与 HTML。
