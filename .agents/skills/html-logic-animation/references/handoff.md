# html-animation-handoff/v2 任务交接

只读分配的输入与选择器，独立审核仍查完整必需证据。仅写 allowed_writes。工件和回执各保存一次，兼容时复用独占 manifest。无可写回执路径就报阻塞。

## 回执

- 必填 schema（html-animation-handoff/v2）、task_id、status（completed、blocked、failed、needs_input）、outputs（工作区相对 path 和小写 sha256 的引用列表）、blockers（列表）、next_action。
- 同时必填 chain_versions（对象）、render_modes（2d/3d 列表）、semantic_frame_ids、validation_refs、open_findings、failure_signatures。completed 要求没有未决问题和失败验证。
- completed 须有输出且无 blocker。报告结论与任务状态分开记录。用本技能的 Python 3 命令校验，成功后由总控登记。

```text
python scripts/animation_exchange.py receipt <workspace> --request <receipt.json>
```

消息只发 status、task_id、一句结果、回执路径和哈希、阻塞数及 next_action，软上限 200 token。正文和详细发现留在工件。

## 按需查询

同一脚本改用 query 和请求文件。queries 数组每项含 ref（同上）和 selector，合批读取。JSON/YAML 用 /steps/S01，JSONL 用 id:值（匹配 id、symbol 或 source_path），文本用 lines:1-20 或 anchor:S01（匹配 <!-- id:S01 -->）。
max_chars 默认 6000 字符。按序拼接 content_fragment，有 next_cursor 时用相同 queries 和返回的游标作 cursor 续读，不能当作已读全。
