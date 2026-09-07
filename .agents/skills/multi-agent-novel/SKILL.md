---
name: multi-agent-novel
description: Coordinate specialized Codex agents to analyze, plan, draft, review, revise, and resume long-form fiction or reference corpora. Use for novels, multi-agent writing, manuscript/corpus analysis, story outlines, chapter drafting, continuity, review, or continuing a novel workspace. Do not use for a one-off short passage unless the user requests a multi-agent workflow.
---
# Multi-Agent Novel

小说 v3 在 `novels/<slug>/` 独立运行，使用 `novel-handoff/v3`。
主线程担任 novel_director；选择必要角色，不默认派发全部写手。旧工作区拒绝恢复，保留原文件。

## 开始与恢复

1. 使用 [routing.md](references/routing.md) 区分新作、续写、改稿、审核、语料学习；只推进所需阶段。
2. Python 3 运行 scripts/init_novel.py 创建新工作区；review_level 默认 6，mode 默认 interactive。恢复先运行校验和读取 next_action。
3. 派发前读取 [exchange.md](references/exchange.md)；生产阶段遵循 [workflow.md](references/workflow.md) 和 [workspace-schema.md](references/workspace-schema.md)。
4. 新 Agent 默认 fork_turns: "none"，接收目标、必要约束、局部引用和独占写入边界。按角色加载参考契约与 guide 条目。
5. 原任务修复复用 owner；上下文膨胀或任务改变时从精简检查点恢复。总控只读回执与需要决策的冲突。

## 章节生产

- 新作或结构变化由 outline_writer 生成大纲及既有 Mermaid 视图，经 review_editor 通过。interactive 还需用户批准；autopilot 按已授权范围推进。
- 连续性依赖章节顺序写作。大纲写手提交单一 packet specification，scripts/novel_exchange.py packet 确定性生成 core、beats、角色 view 和 manifest。
- 每 Beat 一个 prose owner；辅助角色使用 constraints 或 fragments。角色只读 core、分配 Beat、自己的 view、相关 canon 与 guide。
- Specialist 使用组件哈希绑定依赖，局部角色约束改变不重跑无关 layer。公共硬约束变化使依赖它的层失效。
- chapter_integrator 独占完整候选和 manifest；continuity_editor 独立检查正文、canon 和状态；review_editor 执行最终审核。
- 审核前读 [review-rubric.md](references/review-rubric.md)，四项硬闸门始终执行，review_level 0 只跳过可选文学评分。不得以 delta 代替必要的正文检查。
- 集成和审核仍绑定精确字节哈希。变化使受影响后代失效；按定向问题返修，保留重试预算。
- 只有总控提交批准章节、canon、events、checkpoint 与 run-state；不覆盖用户改稿或未获修订授权的批准章节。

## 学习、外部能力与交付

有具体知识缺口才按 [growth-protocol.md](references/growth-protocol.md) 学习。语料任务读 [corpus-learning.md](references/corpus-learning.md)，仅激活模块时读 [narrative-ledgers.md](references/narrative-ledgers.md)。
外部 Skill 通过自己的 intake 独立运行，只返回候选；不能改小说 canon。只读引用和跨域深度见 exchange。
每次运行 scripts/validate_novel.py <workspace>，命名里程碑使用 --expect-phase；完成记录准确 next_action。
消息返回短结果和 receipt 引用，不回传章节、台账、整份审核或研究正文。
