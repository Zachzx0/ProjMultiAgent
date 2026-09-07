# html-animation 跨 Skill 入口

仅 director 在确实需要跨域能力时读取本文件。

## 六向互调

只在外部能力是当前交付的必要步骤时调用；调用方 director 直接派发目标 director，无额外中转 Agent。
目标在 animations/<slug>/ 独立初始化。三类根平行，无目录嵌套。用户自定义项目基址通过 --project 指定。
跨域只读引用：source_skill、source_run_id、workspace（项目相对根/slug）、path（来源工作区相对）、
sha256、selectors。source_skill 为 code-analysis、novel 或 html-animation。
本地绝对定位仅出现在工具参数中，不进入分享报告。

目标原生 intake 的 schema 为 html-animation-intake/v2；必需字段为
call_id、root_run_id、parent_call_id、objective、capability、required、parameters、authorization、inputs、ancestry。
parameters 保存已解析模型、任务目标和契约版本；authorization 保存原授权边界，不授予新权限。
能力：代码 inventory/syntax/chains/diagrams；小说 outline/packet/chapter/review/research；动画 analyze/render/validate。
任意来源均可请求目标支持的能力，但输入必须足够；缺少源码等必要输入时停止该能力而非捏造。
ancestry 每帧保存 skill、run_id、capability、signature；含原调用者，第一条外部边深度 1，深度 3 允许，4 拒绝。
签名绑定目标 Skill、能力、输入版本、选择器和参数；模型或契约变化产生不同签名。相同祖先请求或同一运行能力回环拒绝。

```text
python scripts/animation_exchange.py intake <receiver-workspace> --project <project> --request <native-intake.json> --accept
```

accept 只写接收方 state/inbound-calls/<call_id>.json，不启动模型。接收方 director 登记返回引用到
自己的 state/exchange.json inputs，再按本 Skill 所需阶段执行；不能强制所有 intake 重跑新任务全流程。
调用方的独占 state/outbound-calls/<call_id>.json 使用本地 html-animation-call/v2，
含 call_id、target_skill、signature、required、inputs。该 inputs 是目标原生 intake 的输入引用。
接收方输出本地 receipt；调用方 state/external-results/<call_id>.json 含 call_id、call_path、signature、
receipt（外部引用）。用 result 命令核对，再登记 results。外部 receipt 不冒充本 Skill envelope。
正常交付复用已存在且通过验证的输入签名及结果，不再次调用；signature 和 receipt 哈希仍须匹配。

启动、恢复、接受结果时重核哈希。失败后 director 将相应输入状态标 external_input_stale、后代标 stale，
phase/status 记录 blocked，保留 next_action；校验命令只报告错误，不擅自改共享状态。
required 失败阻塞对应依赖；optional 失败只记录 optional_failed，不损坏父产物。
调用方不能改接收方，接收方不能改来源；allowed_writes 是任务边界，不能冒充操作系统沙箱。
全局并发预算包括主线程、所有 director 和叶子；资源不足排队，不能每个 Skill 都按满额派发。

## 结果绑定和确定性组装

跨 Skill 原生 receipt 额外记录 call_id 与 input_signature，必须匹配调用方登记且哈希绑定的 outbound-call。
调用方先登记 calls 再使用 result；结果接收通过目标公开的 receipt 命令复核，不导入目标实现。
外部 query 的 selector 必须匹配 state/exchange.json inputs 中登记的已接受 intake；不能在 query 中自行扩大授权。

compose <workspace> --request <request.json> 接收 output_path 和 parts；part 为 text、ref 或 ref+selector。
它只复制哈希已核验的本地输入，返回短产物引用，拒绝覆盖已有版本。生成候选后由 director 验收/提交正式文件。
