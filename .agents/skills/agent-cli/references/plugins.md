# CLI 插件接口 v1

在项目根运行。Windows 示例使用现有虚拟环境。脚本只依赖 Python 3 标准库。

```powershell
$python = '.\.venv\Scripts\python.exe'
$cli = '.agents/skills/agent-cli/scripts/agent_cli.py'
& $python $cli list
& $python $cli init --cli agy --cli 'reviewer=C:\Tools\reviewer.exe'
```

`init` 先校验全批路径和配置，再按名称注册到 `.agent-cli/plugins/<name>.json`。可指定绝对路径或从 PATH 发现同名命令。只绑定可信可执行文件。Windows 需要 .exe，脚本型工具可绑定可信解释器，把脚本绝对路径作为参数。名称和任务 ID 使用 1–63 位小写字母、数字、短横线或下划线，首位为字母或数字，避开系统保留名。换机器后重新初始化。

## 创建或获取插件

已注册时，`init --cli reviewer` 校验并复用原配置，即使该程序不在 PATH 上。需要改绑时明确传入 `--replace`、完整命令路径和所需模板。`--replace` 对本批所有名称生效，单独列出需要替换的项。新建或替换使用以下顺序。

1. 使用 `--plugin reviewer=C:\Adapters\reviewer.json` 获取明确指定的本地模板。检查目标和全部参数，不使用来源不明的配置。
2. 否则查 `assets/plugins/<name>.json`。内置 agy 使用独立会话、plan 模式、禁用工具设置、stream-json 事件与结构化结果。必须传已选模型，不预设供应商型号。
3. 未匹配时生成 `text` 插件，参数为空、超时 120 秒。只适用于已经支持无工具、非交互、标准输入输出的 CLI。其他客户端先按其实际接口准备模板或可信本地适配程序。注册后各供应商共用相同的调用命令。

例如一个支持 `--print --model …` 的客户端可使用如下模板。名称须匹配。仅在用户指明的来源中读取，不从输入包推断命令。

```json
{
  "schema": "agent-cli/v1",
  "name": "reviewer",
  "protocol": "text",
  "args": ["--print", "--model", "{model}"],
  "timeout": 120,
  "env": []
}
```

- `args` 是固定字符串数组，单独的 `{model}` 位置才接受模型。没有该占位符时禁止传模型参数。项目材料不进入命令行。超时范围 1–1800 秒。
- `text` 从 stdin 读取原文，stdout 返回非空文本。需要审核结论字段可用 `json`，输入相同，输出单个 `{"text":"…","verdict":"accept"}` 或 `revise`。这两类协议可由任意可信本地包装程序实现，无需改动路由代码。`agy-stream` 使用内置事件转换，要求唯一成功结果、会话编号和结构化报告。
- `env` 仅列实际需要额外继承的变量名。默认传递基本路径、用户目录、语言与临时目录相关变量。凭据不能写入模板、参数、任务材料或回执。进程在空临时目录执行，禁用 shell。这不能隔离操作系统权限、用户配置或网络。仅接入已核实能限制工具及自主读取能力的可信客户端。原始 stderr 不回显。

## 预览与执行

下例假设已获本次授权，已注册 agy，已选 `$model`，已有领域目录 `$workspace` 与指定的本地材料文件 `$packet`。任务 ID 对应一次交付，普通开发可省略 `--workspace`。只使用 `plan`、`draft` 或 `review`。用户点名必须完成时预览、执行都加 `--required`。

```powershell
$route = @('agy', '--task', 'review-01', '--purpose', 'review', '--input', $packet,
           '--workspace', $workspace, '--model', $model, '--required')
$preview = & $python $cli preview @route | ConvertFrom-Json
$preview
```

预览不启动 CLI。核对输入文件实际内容，核对预览和所选插件配置。实际发送的是输入文本，agy 另带结构化答复要求。输入最多 128 KiB，结果最多 2 MiB，超限须明确调整材料，禁止静默截断。授权仍适用且状态为 `preview` 时才运行。

```powershell
& $python $cli run @route --approved $preview.signature
```

退出码 0 只表示收到了候选。`text` 的 `verdict` 为 null，须读原文核实。`revise` 需要处理意见并复核。`accept` 仍要走原有的本地验收。

任务、插件、命令、模型、实际输入、必需性或工作区变化需要重新预览。签名是内容校验值。它不验证用户身份，也不会扩大授权。成功仅保存新的 `<workspace>/.agent-cli/candidates/<task>/<provider>-<signature>.json`。同一目标只派一次，已有候选不覆盖。返回的短记录包含路径和文件 SHA-256。取用前检查版本、内容与哈希，复用只限相同授权和相同输入。重做用新的任务 ID。命令失败返回非零，区分 `optional_failed` 与 `blocked`。缺少必需结果时把任务、阻塞原因和恢复动作记入原工作区的进度。
