# html-animation-handoff/v2 总控交接

本技能独立维护 run-manifest.yaml。Python 3 和 PyYAML 运行 scripts/animation_exchange.py。叶子直读[回执与局部查询](handoff.md)，不加载总控、跨域或其他角色的契约。

- 新任务用 fork_turns="none"，只传 task_id、目标、硬约束、输入引用和选择器、精确 allowed_writes、验收标准。模型阶梯和历史留在运行清单。
- 并发预算内仅并行前置门禁已通过且写入互斥的任务。每件工件单一作者，独立审核检查必要原件。同任务定向返修复用原 owner，保留重试上限。
- 验收时按[原生回执](handoff.md)核对版本和证据。通过 receipt 校验后仅总控登记引用到 state/exchange.json 的 receipts。短通知不复制正文，不以自报 PASS 代替检查。
- 仅总控发起、恢复跨 Skill 调用或接收结果时读[跨域协议](cross-skill.md)。外部 CLI 候选或意见不能代替原生回执与验收。

## 按需组装与审计

```text
python scripts/animation_exchange.py compose <workspace> --request <request.json>
python scripts/animation_exchange.py validate <workspace>
```

请求含 output_path 和 parts，每项为 text、ref 或 ref 加 selector。脚本校验哈希后复制本地输入，拒绝覆盖，返回短引用。总控验收后提交正式文件。

按同模型、范围和门禁分别比较首次运行、返修、恢复。记录可得的输入、输出与缓存 usage，包含生成的工具参数和工具回显。无用量时只报告字符或字节代理指标，30% 为试验目标。
