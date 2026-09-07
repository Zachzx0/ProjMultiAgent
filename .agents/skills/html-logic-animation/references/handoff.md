# html-animation 独立交接与局部读取

仅本 Skill 解释 html-animation-handoff/v2。工作区版本 2，运行清单为 run-manifest.yaml。
Python 3 需要 PyYAML；项目 requirements-dev.txt 固定测试依赖。模块 animation_exchange.py 不导入其他 Skill。

## 派发和返回

新 Agent 使用 fork_turns: "none"。派发内联目标、用户硬约束、相关引用、精确 allowed_writes、验收标准和 task ID。
大任务参数、模型阶梯及历史记录保留在运行清单，叶子按需读相关字段。
同任务修复复用 owner；无关任务不携带旧会话。单一工件作者、独立审核和现有重试门禁保留。

持久 receipt 必需字段：`schema`、`status`、`task_id`、`outputs`、`chain_versions`、`render_modes`、`semantic_frame_ids`、`validation_refs`、`open_findings`、`failure_signatures`、`blockers`、`next_action`。
schema 固定为 html-animation-handoff/v2；status 为 completed、blocked、failed、needs_input。
outputs 为 path/sha256 引用列表；完成必须有输出且 blockers 为空。其他领域字段按下节规定。
receipt 必须写在独占路径；已有 manifest 可以同时承担 receipt，禁止再生成一份相同摘要。
所有 receipt 通过本地 receipt 命令后登记到 state/exchange.json 的 receipts；不以模型自报 PASS 代替检查。
完成通知只内联 status、task_id、一句话结果、receipt 引用、blocker 数和 next_action，200 token 为软上限。
短进度不落独立文件；详细正文、状态 delta、报告和完整清单不复制进通知。

## 批量读取

```text
python scripts/animation_exchange.py query <workspace> --request <query.json>
python scripts/animation_exchange.py receipt <workspace> --request <receipt.json>
python scripts/animation_exchange.py validate <workspace>
```

query.json 含 queries 数组；每项为 ref 和 selector。ref 为工作区相对 path 与小写无前缀 sha256。
JSON/YAML 用 JSON Pointer，如 /steps/S01；JSONL 用 id:符号ID（也可精确 symbol/source_path）；
Markdown 用 anchor:S01，对应 <!-- id:S01 -->，或哈希绑定的 lines:1-20。
一次组合多个必要片段，不先逐个打开 manifest。工具本地计算哈希，不回显文件全文。
默认 max_chars=6000，是字符预算而非精确 token 上限。返回 content_fragment、next_cursor 和 remaining_chars；
有 next_cursor 就按需续读，不能把首段当完整数据。游标绑定查询和哈希；没有选择器不得默认全文。

## Token 与审计

写文件时模型生成的正文/工具参数、读取后的工具输出都会产生相应上下文；本地脚本复制和筛选未回显数据不会自动进入模型。
不要宣称 Markdown 改 JSON 就必然省 token。角色只读必需参考文件，总控不重复解释已验收细节。
完整正文、冻结证据及必需独立审核仍保留；摘要不能替代应当实际检查的材料。
比较相同模型、任务范围和质量门禁的首次运行、返修、恢复；记录可得 usage，区分输入、输出和缓存。
无 usage 时只报告字符/字节代理指标。协作开销降低 30% 是试验目标，不是已测量结果。


## 确定性组装

compose <workspace> --request <request.json> 接收 output_path 和 parts；part 为 text、ref 或 ref+selector。
它只复制哈希已核验的本地输入，返回短产物引用，拒绝覆盖已有版本。生成候选后由 director 验收/提交正式文件。
跨 Skill 仅由 director 按 [cross-skill.md](cross-skill.md) 发起；叶子不读取其他 Skill 契约。
