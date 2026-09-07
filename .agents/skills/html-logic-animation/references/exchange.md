# html-animation 交接路由

- 普通派发、完成通知、局部查询、receipt 或报告组装：读取 [handoff.md](handoff.md)。
- director 发起/恢复外部能力调用或接受外部结果时：再读取 [cross-skill.md](cross-skill.md)。
- 叶子不读取跨 Skill 协议或其他角色文档。
- 独立本地实现：scripts/animation_exchange.py；原生 receipt 为 html-animation-handoff/v2。
- 普通任务只需要相应角色与当前阶段的契约，不加载全部参考文件。
