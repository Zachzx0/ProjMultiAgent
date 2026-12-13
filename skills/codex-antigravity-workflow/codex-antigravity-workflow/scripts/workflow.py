import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath


AGENT_PATHS = Path(__file__).resolve().parent.parent / "agent-paths.json"
CODEX_MODEL = "gpt-6.1-sol"
ANTIGRAVITY_MODEL = "gemini-4-neon-xhigh"


def locate_cli(directory, command):
    name = command + (".exe" if os.name == "nt" else "")
    path = Path(directory).expanduser().resolve()
    if path.is_file() and os.path.normcase(path.name) == os.path.normcase(name):
        return path
    if path.is_dir():
        for candidate in (path / name, path / "bin" / name):
            if candidate.is_file():
                return candidate
        candidates = [candidate for candidate in path.glob(f"bin/*/{name}") if candidate.is_file()]
        if len(candidates) == 1:
            return candidates[0]
        if candidates:
            raise ValueError(f"{path} 下有多份 {name}，请提供要使用的可执行文件所在目录。")
    raise ValueError(f"在 {path} 找不到 {name}，请提供该命令行程序所在的目录。")


def init_agent_paths(args):
    paths = {"codex": locate_cli(args.codex_dir, "codex"),
             "antigravity": locate_cli(args.antigravity_dir, "agy")}
    versions = {}
    for agent, path in paths.items():
        try:
            result = subprocess.run([str(path), "--version"], capture_output=True, timeout=15,
                                    encoding="utf-8", errors="replace", check=True)
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError(f"{agent} 的版本检查失败：{path}。{exc}") from exc
        versions[agent] = (result.stdout.strip() or result.stderr.strip())
        if not versions[agent]:
            raise ValueError(f"{path} 未返回版本信息，请核对安装目录。")
    executables = {agent: str(path) for agent, path in paths.items()}
    atomic_text(AGENT_PATHS, wr_json(executables))
    print(wr_json({"config": str(AGENT_PATHS), "executables": executables, "versions": versions}))


def antigravity_executable():
    if AGENT_PATHS.exists():
        try:
            path = Path(json.loads(AGENT_PATHS.read_text(encoding="utf-8"))["antigravity"])
        except (ValueError, KeyError, TypeError) as exc:
            raise ValueError(f"{AGENT_PATHS} 中的 Antigravity 路径无效，请重新初始化。") from exc
        if not path.is_absolute() or not path.is_file():
            raise ValueError(f"已配置的 Antigravity 路径不可用：{path}，请重新初始化。")
        return str(path)
    binary = Path.home() / ".gemini" / "bin" / ("agy.exe" if os.name == "nt" else "agy")
    executable = str(binary) if binary.is_file() else shutil.which("agy")
    if not executable:
        raise RuntimeError(f"找不到 Antigravity 命令行，请检查 {binary} 或 PATH。")
    return executable


def agy_call(prompt: str, context_dir: Path, conversation: str | None) -> dict:
    """仅向 Antigravity 提供本次送审正文，返回该轮完整报告与真实会话编号。"""

    actions = ("read_file", "write_file", "command", "read_url", "execute_url", "mcp")
    settings = {"permissions": {"deny": [f"{action}(*)" for action in actions]}}
    schema = {
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "完整中文方案、意见或审查报告"},
            "verdict": {"type": "string", "enum": ["accept", "revise"]},
        },
        "required": ["text", "verdict"],
    }
    command = [
        antigravity_executable(), "--model", ANTIGRAVITY_MODEL, "--mode", "plan", "--disable-slash-commands",
        "--settings", json.dumps(settings), "--json-schema", json.dumps(schema),
        "--input-format", "stream-json", "--output-format", "stream-json", "--print-timeout", "10m",
    ]
    if conversation:
        command.extend(["--conversation", conversation])
    body = ("仅使用随消息附上的材料，不调用任何工具。请用中文完整答复当前任务。"
            "审查时仅在当前送审版本已满足要求时返回 accept；需要修改或补充证据时返回 revise。"
            "提交独立初稿时将完整方案写入 text。\n\n" + prompt)
    message = {"event": "user", "message": {"content": body}}
    # 单独的空目录隔离当前业务仓和讨论档案；长补丁经标准输入，避免 Windows 命令行长度限制。
    with tempfile.TemporaryDirectory(prefix="codex-agy-input-") as isolated:
        try:
            result = subprocess.run(
                command, cwd=isolated, input=json.dumps(message, ensure_ascii=False) + "\n",
                encoding="utf-8", capture_output=True, timeout=630,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("Antigravity 在时限内没有完成，当前步骤可重试。") from exc
    records = []
    failed_tool = None
    for line in result.stdout.splitlines():
        if not line.strip():
            continue
        try:
            event = json.loads(line)
        except ValueError as exc:
            raise RuntimeError("Antigravity 返回了无效的事件，当前步骤可重试。") from exc
        if not isinstance(event, dict):
            raise RuntimeError("Antigravity 事件结构无效。")
        if event.get("event") == "result":
            records.append(event.get("result"))
        elif event.get("event") == "step_update":
            step = event.get("step_update") or {}
            tool = step.get("tool_info") or {}
            if tool.get("error"):
                failed_tool = tool.get("name") or step.get("tool_name") or "未知工具"
    if result.returncode or len(records) != 1 or not isinstance(records[0], dict):
        error = records[-1].get("error") if records and isinstance(records[-1], dict) else ""
        detail = str(error or result.stderr.strip() or "未收到唯一的最终结果")
        if "authenticat" in detail.lower():
            raise RuntimeError(f"Antigravity 认证未完成（{detail[:300]}）。请先确认当前执行环境能访问网络及已有登录态；需要登录时在终端启动 agy，再重试当前步骤。")
        raise RuntimeError(f"Antigravity 调用失败（退出码 {result.returncode}）：{detail[:1500]}")
    record = records[0]
    if record.get("status") != "SUCCESS":
        raise RuntimeError(f"Antigravity 未完成：{record.get('error') or record.get('status')}")
    if failed_tool:
        raise RuntimeError(f"Antigravity 调用工具 {failed_tool} 失败，请补充所需材料后重试当前步骤。")
    identifier = record.get("conversation_id")
    if not isinstance(identifier, str) or not identifier.strip() or (conversation and identifier != conversation):
        raise RuntimeError("Antigravity 返回的会话编号缺失或与本需求不符。")
    report = record.get("structured_output")
    if not isinstance(report, dict):
        raise RuntimeError("Antigravity 缺少结构化报告。")
    text, verdict = report.get("text"), report.get("verdict")
    if not isinstance(text, str) or not text.strip() or verdict not in ("accept", "revise"):
        raise RuntimeError("Antigravity 的报告正文或结论无效。")
    return {"text": text, "conversation": identifier, "verdict": verdict}


def _g_run(repo, *args, data=None, extra_env=None, check=True):
    env = os.environ.copy()
    for name in ("GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
        env.pop(name, None)
    env["GIT_LITERAL_PATHSPECS"] = "1"
    if extra_env:
        env.update(extra_env)
    result = subprocess.run(
        ["git", "-C", str(repo), *args], input=data, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, env=env, check=False,
    )
    if check and result.returncode:
        detail = (result.stderr or result.stdout).decode("utf-8", "replace").strip()
        raise RuntimeError(f"Git 操作失败（{result.returncode}）：{detail}")
    return result


def _g_text(repo, *args):
    return _g_run(repo, *args).stdout.decode("utf-8").rstrip("\r\n")


def git_root(cwd: Path) -> Path:
    return Path(_g_text(cwd, "rev-parse", "--show-toplevel")).resolve()


def head(repo: Path) -> str:
    result = _g_run(repo, "rev-parse", "--verify", "--quiet", "HEAD", check=False)
    if result.returncode == 1:
        return ""
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", "replace"))
    return result.stdout.decode("ascii").strip()


def ensure_ignored(cwd: Path, archive: Path) -> None:
    repo = git_root(cwd)
    if (archive.is_symlink() or getattr(archive, "is_junction", lambda: False)()
            or archive.resolve().parent != cwd.resolve()):
        raise ValueError("协作目录必须直接位于启动目录，且不能借用外部链接。")
    name = archive.resolve().relative_to(repo).as_posix()
    if "\n" in name or "\r" in name or name == ".":
        raise ValueError("仓库根目录和含换行的目录名不能用作协作目录。")
    if _g_run(repo, "ls-files", "-z", "--", name).stdout or (
        head(repo) and _g_run(repo, "ls-tree", "-z", "HEAD", "--", name).stdout
    ):
        raise ValueError("协作目录中已有 Git 跟踪内容，请先处理目录冲突。")
    probe = "./" + name + "/"
    check_env = {"GIT_LITERAL_PATHSPECS": "0"}
    ignored = _g_run(repo, "check-ignore", "-q", "--", probe, extra_env=check_env, check=False)
    if ignored.returncode == 0:
        return
    if ignored.returncode != 1:
        raise RuntimeError(ignored.stderr.decode("utf-8", "replace"))
    exclude_path = Path(_g_text(repo, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"))
    exclude_path.parent.mkdir(parents=True, exist_ok=True)
    pattern = "/" + "".join("\\" + ch if ch in "\\*?[]#! " else ch for ch in name) + "/\n"
    with exclude_path.open("a+b") as target:
        if target.tell():
            target.seek(-1, os.SEEK_END)
            separator = b"" if target.read() == b"\n" else b"\n"
        else:
            separator = b""
        target.write(separator + pattern.encode("utf-8"))
    _g_run(repo, "check-ignore", "-q", "--", probe, extra_env=check_env)


def _g_paths(repo, paths):
    root = repo.resolve()
    seen = set()
    result = []
    for entry in paths:
        p = Path(entry)
        rel = p.as_posix()
        if (not isinstance(entry, str) or not p.parts or p.is_absolute() or PureWindowsPath(entry).drive
                or any(ch in entry for ch in "\0\r\n") or ".." in p.parts
                or any(part.casefold() in (".git", ".codex-antigravity-workflow") for part in p.parts)):
            raise ValueError(f"轮次范围需要仓库根目录下的具体文件：{entry!r}")
        path = root / p
        if not path.resolve().is_relative_to(root) or path.is_dir():
            raise ValueError(f"轮次范围越过仓库或包含目录：{entry}")
        for parent in path.parents:
            if parent == root:
                break
            if parent.is_symlink() or getattr(parent, "is_junction", lambda: False)() or (parent / ".git").exists():
                raise ValueError(f"轮次文件穿过链接或嵌套 Git 仓库：{entry}")
        key = os.path.normcase(rel)
        if key not in seen:
            result.append(rel)
            seen.add(key)
    if not result:
        raise ValueError("需要至少一个具体的轮次文件。")
    return sorted(result)


def _g_zlist(paths):
    return b"".join(path.encode("utf-8") + b"\0" for path in paths)


def _g_names(result):
    return [entry.decode("utf-8") for entry in result.stdout.split(b"\0") if entry]


def check_round_start(repo: Path, paths: list[str]) -> None:
    paths = _g_paths(repo, paths)
    status = _g_run(repo, "status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching", "--", *paths)
    if status.stdout:
        raise ValueError("本轮目标文件已有改动或已被忽略；请先将所需内容纳入基线，或使用独立工作区。\n"
                         + status.stdout.decode("utf-8", "replace").strip())
    if any(line.startswith("S ") for line in _g_names(_g_run(repo, "ls-files", "-v", "-z", "--", *paths))):
        raise ValueError("有目标文件未在此稀疏工作区检出，请先按项目约定扩展检出范围。")


def capture(repo: Path, paths: list[str], baseline: str) -> dict:
    paths = _g_paths(repo, paths)
    if head(repo) != baseline:
        raise ValueError("当前 HEAD 已偏离本轮基线，请核对新的送审版本。")
    with tempfile.TemporaryDirectory(prefix="codex-agy-index-") as tmp:
        index_env = {"GIT_INDEX_FILE": str(Path(tmp, "index"))}
        _g_run(repo, "read-tree", baseline or "--empty", extra_env=index_env)
        tracked = set(_g_names(_g_run(repo, "ls-files", "-z", "--", *paths, extra_env=index_env)))
        active = [name for name in paths if name in tracked or os.path.lexists(repo / name)]
        if active:
            _g_run(repo, "add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul",
                   data=_g_zlist(active), extra_env=index_env)
        tree = _g_run(repo, "write-tree", extra_env=index_env).stdout.decode("ascii").strip()
        base_tree = baseline or _g_run(repo, "mktree", data=b"").stdout.decode("ascii").strip()
        diff = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames"]
        patch = _g_run(repo, "-c", "core.quotePath=false", *diff, "--full-index", "--binary", base_tree, tree, "--")
        changed = _g_names(_g_run(repo, *diff, "--name-only", "-z", base_tree, tree, "--"))
    return {"id": tree, "patch": patch.stdout.decode("utf-8", "backslashreplace"), "paths": changed}


def _g_committed(repo, baseline, snapshot_id, message, approval):
    current = head(repo)
    if not current or current == baseline:
        return None
    parents = _g_text(repo, "show", "-s", "--format=%P", current)
    tree = _g_text(repo, "rev-parse", current + "^{tree}")
    if parents != baseline or tree != snapshot_id:
        raise ValueError("HEAD 已变化，当前提交的父提交或内容与获批版本不匹配。")
    reflog = _g_text(repo, "reflog", "show", "-1", "--format=%gs", "HEAD")
    expected_message = _g_run(repo, "stripspace", data=message.encode("utf-8")).stdout.rstrip(b"\n")
    actual_message = _g_run(repo, "show", "-s", "--format=%B", current).stdout.rstrip(b"\n")
    if not reflog.startswith(approval + ":") and actual_message != expected_message:
        raise ValueError("提交内容相同，但提交说明及操作记录与本次批准不符，请人工核对。")
    return current


def commit_approved(repo: Path, paths: list[str], baseline: str, snapshot_id: str, message: str) -> str:
    approval = "codex-antigravity-" + hashlib.sha256(
        "\0".join((baseline, snapshot_id, message)).encode("utf-8")
    ).hexdigest()
    previous = _g_committed(repo, baseline, snapshot_id, message, approval)
    if previous:
        return previous
    current = capture(repo, paths, baseline)
    if current["id"] != snapshot_id:
        raise ValueError("代码自送审后已变化，请重新审查并批准。")
    changed = current["paths"]
    if not changed:
        raise ValueError("获批版本没有可提交的文件变更。")
    symbolic = _g_run(repo, "symbolic-ref", "-q", "HEAD", check=False)
    target_ref = symbolic.stdout.decode("utf-8").strip() or "HEAD"

    # 在引用真正更新前校验最终提交，仓库已有 hook 对暂存内容的修改也需要重新送审。
    with tempfile.TemporaryDirectory(prefix="codex-agy-commit-") as tmp:
        guard = Path(tmp, "approved-tree.sh")
        guard.write_text(
            '#!/bin/sh\n'
            '[ "$1" = prepared ] || exit 0\n'
            'while read -r old new ref; do\n'
            '  [ "$ref" = HEAD ] || [ "$ref" = "$AGW_TARGET" ] || continue\n'
            '  [ "$(git rev-parse "$new^{tree}")" = "$AGW_TREE" ] && '
            '[ "$(git show -s --format=%P "$new")" = "$AGW_PARENT" ] || '
            '{ echo "Git: the final tree differs from the approved revision" >&2; exit 1; }\n'
            'done\n', encoding="utf-8", newline="\n",
        )
        hook = "codex-agy-" + uuid.uuid4().hex
        opts = ["-c", f"hook.{hook}.event=reference-transaction",
                "-c", f"hook.{hook}.command=sh {shlex.quote(guard.as_posix())}"]
        listing = _g_run(repo, *opts, "hook", "list", "reference-transaction", check=False)
        if listing.returncode or hook.encode("ascii") not in listing.stdout:
            raise RuntimeError("此 Git 无法叠加提交内容核验 hook，当前版本不能自动提交。")
        indexed = set(_g_names(_g_run(repo, "ls-files", "-z", "--", *changed)))
        new = [name for name in changed if name not in indexed and os.path.lexists(repo / name)]
        if new:
            _g_run(repo, "add", "-N", "--pathspec-from-file=-", "--pathspec-file-nul", data=_g_zlist(new))
        try:
            msg = Path(tmp, "message")
            msg.write_text(message, encoding="utf-8")
            _g_run(repo, *opts, "commit", "--only", "-F", str(msg), "--pathspec-from-file=-",
                   "--pathspec-file-nul", data=_g_zlist(changed),
                   extra_env={"AGW_TARGET": target_ref, "AGW_TREE": snapshot_id, "AGW_PARENT": baseline,
                              "GIT_REFLOG_ACTION": approval})
        except (OSError, RuntimeError):
            if new and head(repo) == baseline:
                staged = set(_g_names(_g_run(repo, "diff", "--cached", "--name-only", "-z", "--", *new)))
                untouched = [name for name in new if name not in staged]
                if untouched:
                    _g_run(repo, "rm", "--cached", "--quiet", "--ignore-unmatch", "--", *untouched)
            raise
    actual = _g_committed(repo, baseline, snapshot_id, message, approval)
    if not actual:
        raise RuntimeError("Git 没有生成对应的本地提交。")
    return actual


ARCHIVE = ".codex-antigravity-workflow"
STATE = "进度.json"
ACTIONS = {
    "plan_a": "write --file 初稿",
    "plan_b": "agy",
    "plan_c": "write --file 对B的审查",
    "plan_d": "agy",
    "plan_e": "propose --file 完整候选方案 --report 对审查的回应 --round 轮次标题（可重复）",
    "plan_f": "agy",
    "plan_final": "propose --file 完整候选方案 --report 对剩余分歧的回应 --round 轮次标题（可重复）",
    "plan_vote": "agy",
    "human_plan": "等待真人复核方案",
    "round_ready": "begin-round --path 仓根相对文件（可重复）",
    "code_a": "deliver --file 本轮修改及验证报告",
    "code_agy": "agy",
    "code_reply": "deliver --file 逐项回应及验证报告 --verdict accept或revise",
    "human_code": "等待真人复核本轮代码",
    "committing": "commit",
    "done": "需求已完成",
}


def wr_json(value):
    return json.dumps(value, ensure_ascii=False, indent=2)


def atomic_text(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w",
                                     encoding="utf-8", newline="\n") as temp:
        tmp = Path(temp.name)
        try:
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
        except BaseException:
            temp.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


@contextmanager
def workflow_lock(root):
    with (root / ".lock").open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        if os.name == "nt":
            import msvcrt
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                raise ValueError("该流程正在执行，请稍后查看进度。") from exc
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            if os.name == "nt":
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream, fcntl.LOCK_UN)


def read_input(name):
    content = Path(name).read_text(encoding="utf-8-sig")
    if not content.strip():
        raise ValueError("送审材料不能为空。")
    return content


def safe_title(title):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title).strip().rstrip(" .")
    if not value:
        raise ValueError("请提供需求标题。")
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", value, re.I):
        value = "_" + value
    return value[:90].rstrip(" .")


def save(root, state):
    atomic_text(root / STATE, wr_json(state))


def evidence(root, state, folder, label, content, suffix=".md"):
    name = f"{folder}/{len(state['history']) + 1:03d}-{label}-{uuid.uuid4().hex[:6]}{suffix}"
    atomic_text(root / name, content)
    state["history"].append({"time": datetime.now(timezone.utc).isoformat(), "step": state["phase"],
                         "label": label, "file": name})
    return name


def dispatch_for(root, state):
    phase = state["phase"]
    if phase in ("plan_a", "plan_c", "plan_e", "plan_final"):
        role, sequence = "planner", state["discussion"]
    elif phase in ("round_ready", "code_a", "code_reply"):
        role, sequence = "coder", state["round"]
    elif phase in ("plan_b", "plan_d", "plan_f", "plan_vote", "code_agy"):
        return {"executor": "antigravity", "model": ANTIGRAVITY_MODEL}
    elif phase in ("human_plan", "human_code"):
        return {"executor": "human"}
    else:
        return {"executor": "coordinator"}
    # 同一需求与轮次可以从归档重建派工名称，人工退回代码时继续使用本轮编码者。
    # 模型调整后重新派工，避免接续使用旧模型的子 Agent。
    identity = os.path.normcase(str(root.resolve())) + "\0" + CODEX_MODEL
    run_key = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:12]
    return {"executor": "codex-subagent", "role": role, "model": CODEX_MODEL,
            "task_name": f"{role}_{run_key}_{sequence}"}


def show(root, state):
    phase = state["phase"]
    result = {"title": state["title"], "directory": str(root), "phase": phase, "next": ACTIONS[phase],
              "required_coordinator_model": CODEX_MODEL, "dispatch": dispatch_for(root, state),
              "discussion": state["discussion"], "round": state["round"], "rounds": state.get("rounds", []),
              "materials": {"requirement": "需求.md", "plan": state["plan"],
                            "plan_feedback": state["plan_feedback"], "code": state.get("code", {})},
              "gate": state.get("gate"), "commits": state["commits"]}
    if state.get("error"):
        result["error"] = state["error"]
    print(wr_json(result))


def start(args):
    cwd = Path.cwd().resolve()
    base = cwd / ARCHIVE
    if base.is_symlink() or (hasattr(base, "is_junction") and base.is_junction()):
        raise ValueError("协作目录不能指向其他目录。")
    original = read_input(args.file)
    title = args.title.strip()
    name = safe_title(title)
    repo = git_root(cwd)
    ensure_ignored(cwd, base)
    base.mkdir(exist_ok=True)
    with workflow_lock(base):
        root = base / name
        serial = 1
        while root.exists():
            if not args.new:
                if root.is_symlink() or (hasattr(root, "is_junction") and root.is_junction()):
                    raise ValueError("此需求目录指向其他位置。")
                state = json.loads((root / STATE).read_text(encoding="utf-8"))
                if state["title"] == title and read_input(root / "需求.md") == original:
                    show(root, state)
                    return
                raise ValueError("已有同名目录。继续时使用 status，创建独立需求使用 --new。")
            serial += 1
            root = base / f"{name}（{serial}）"
        state = {"schema": 1, "title": title, "repo": str(repo), "phase": "plan_a",
             "discussion": 1, "round": 0, "history": [], "plan": {}, "plan_feedback": [],
             "conversation": None, "gate": None, "commits": []}
        with tempfile.TemporaryDirectory(dir=base, prefix=".init-") as tmp:
            prepared = Path(tmp) / "run"
            atomic_text(prepared / "需求.md", original)
            save(prepared, state)
            prepared.rename(root)
        show(root, state)


def plan_dir(state):
    return f"方案讨论/第{state['discussion']:02d}次"


def code_dir(state):
    return f"编码轮次/第{state['round']:02d}轮/第{state['code']['cycle']:02d}次送审"


def content(root, file):
    return (root / file).read_text(encoding="utf-8")


def collect(root, files):
    return "\n\n".join(f"【{f}】\n{content(root, f)}" for f in files)


def plan_text(args):
    titles = [x.strip() for x in args.round]
    if not titles or not all(titles):
        raise ValueError("候选方案需要逐轮给出功能标题。")
    return read_input(args.file) + "\n\n## 执行轮次\n\n" + "\n".join(
        f"{i}. {title}" for i, title in enumerate(titles, 1))


def offer(root, state, args):
    first = state["phase"] == "plan_e"
    label = "E" if first else "第三轮候选"
    report, draft = read_input(args.report), plan_text(args)
    target = state["plan"]
    folder = plan_dir(state)
    target[label + "回应"] = evidence(root, state, folder, "Codex-" + label + "-回应", report)
    target["candidate"] = evidence(root, state, folder, "Codex-" + label + "-确认的完整方案", draft)
    state["rounds"] = [x.strip() for x in args.round]
    state["phase"] = "plan_f" if first else "plan_vote"


def open_gate(root, state, phase, decision):
    state["phase"] = phase
    gate = {"version": uuid.uuid4().hex, **decision}
    gate["record"] = evidence(root, state, "人工复核", "等待复核", wr_json(gate), ".json")
    state["gate"] = gate


def agy_step(root, state):
    phase = state["phase"]
    plan = state["plan"]
    inputs = ["需求.md", *state["plan_feedback"]]
    folder = plan_dir(state)
    if phase == "plan_b":
        question = "基于以下需求独立出初稿B。按功能模块给出每轮目标、改动及验收方式。"
    elif phase == "plan_d":
        inputs.append(plan["A"])
        question = "独立审查Codex初稿A是否完整满足需求和分轮要求。逐项说明遗漏或分歧。"
    elif phase in ("plan_f", "plan_vote"):
        inputs.extend([plan["B"], plan["C"], plan["D"]])
        if phase == "plan_vote":
            inputs.extend([plan["F"], plan["第三轮候选回应"]])
        else:
            inputs.append(plan["E回应"])
        inputs.append(plan["candidate"])
        question = ("回应Codex对你初稿的审查，逐项说明你采纳或保留的意见。"
                    "最后核对材料末尾一字不改的完整候选方案及轮次。仅在认可该版本且没有待解决问题时返回accept。")
    else:
        code = state["code"]
        folder = code_dir(state)
        inputs.extend([plan["candidate"], *code["feedback"]])
        inputs.extend(code["materials"])
        question = (f"审查已批准方案的第{state['round']}轮“{state['rounds'][state['round']-1]}”。"
                    "最新一份完整补丁是本次审查对象。核对实现、当前轮验证和此前意见。"
                    "材料不足或仍有问题时返回revise并指出具体缺口，只在认可当前补丁时返回accept。")
        rules_path = Path(__file__).resolve().parent.parent / "references" / "coding-rules.md"
        rules = rules_path.read_text(encoding="utf-8")
        question += "\n\n同时按以下代码编辑规范检查本轮差异。\n\n" + rules

    prompt = question + "\n\n" + collect(root, inputs)
    req = evidence(root, state, folder, "发给Antigravity的材料", prompt)
    save(root, state)
    try:
        result = agy_call(prompt, root, None if phase == "plan_b" else state["conversation"])
        if not result.get("text", "").strip() or not result.get("conversation") or result.get("verdict") not in ("accept","revise"):
            raise ValueError("Antigravity 没有返回有效的报告。")
    except (RuntimeError, ValueError, OSError) as exc:
        state["error"] = str(exc)
        evidence(root, state, folder, "Antigravity调用失败", f"{req}\n\n{exc}")
        save(root, state)
        raise
    state["conversation"] = result["conversation"]
    state.pop("error", None)
    labels = {"plan_b":"B", "plan_d":"D", "plan_f":"F", "plan_vote":"第三轮确认"}
    if phase == "code_agy":
        n = state["code"]["reviews"]
        label = ("B", "D", "F")[n]
    else:
        label = labels[phase]
    raw = evidence(root, state, folder, "Antigravity-" + label,
                   wr_json(result), ".json")
    if phase == "code_agy":
        code["reviews"] += 1
        code["review"] = {"verdict": result["verdict"], "snapshot": code["snapshot"],
                          "patch": code["patch"], "report": raw}
        code["materials"].append(raw)
        state["phase"] = "code_reply"
    else:
        plan[label] = raw
        if phase == "plan_b":
            state["phase"] = "plan_c"
        elif phase == "plan_d":
            state["phase"] = "plan_e"
        elif phase == "plan_f" and result["verdict"] == "revise":
            state["phase"] = "plan_final"
        else:
            open_gate(root, state, "human_plan", {"consensus": result["verdict"] == "accept",
                      "candidate": plan["candidate"], "review": raw, "rounds": state["rounds"]})


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def verify_candidate(root, state):
    if digest(content(root, state["plan"]["candidate"])) != state["candidate_hash"]:
        raise ValueError("候选方案内容已改变。请恢复送审材料，或在人工复核时退回并提交新版。")


def current_branch(repo):
    return _g_run(repo, "symbolic-ref", "-q", "HEAD", check=False).stdout.decode("utf-8").strip()


def verify_branch(repo, code):
    if current_branch(repo) != code["branch"]:
        raise ValueError("编码工作区已切换分支，请回到本轮开始时的分支。")


def begin_round(root, state, args):
    verify_candidate(root, state)
    previous = state["commits"][-1] if state["commits"] else None
    default_repo = previous["repo"] if previous else state["repo"]
    repo = git_root(Path(args.repo or default_repo).resolve())
    origin = Path(state["repo"])
    def common(path):
        return Path(_g_text(path, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
    if common(repo) != common(origin):
        raise ValueError("编码工作区必须属于启动需求时的 Git 仓库。")
    if previous and _g_run(repo, "merge-base", "--is-ancestor", previous["commit"], "HEAD",
                           check=False).returncode:
        raise ValueError("所选工作区缺少上一轮已批准的提交，请切回包含该提交的工作区。")
    paths = _g_paths(repo, args.path)
    check_round_start(repo, paths)
    state["code"] = {"repo": str(repo), "paths": paths, "base": head(repo), "branch": current_branch(repo), "cycle": 1,
                 "feedback": [], "materials": [], "reviews": 0}
    state["phase"] = "code_a"


def extend_round(root, state, args):
    code = state["code"]
    repo = Path(code["repo"])
    verify_branch(repo, code)
    if head(repo) != code["base"]:
        raise ValueError("当前工作区已离开本轮基线。")
    paths = _g_paths(repo, args.path)
    extra = [path for path in paths if path not in code["paths"]]
    if extra:
        check_round_start(repo, extra)
        code["paths"].extend(extra)
        evidence(root, state, code_dir(state), "本轮补充目标文件", "\n".join(extra))


def deliver(root, state, args):
    first = state["phase"] == "code_a"
    if first == bool(args.verdict):
        raise ValueError("首稿使用 deliver --file；审查回应还需给出 --verdict。")
    code = state["code"]
    repo = Path(code["repo"])
    verify_branch(repo, code)
    if head(repo) != code["base"]:
        raise ValueError("当前 HEAD 已离开本轮基线，请先核对编码工作区。")
    report = read_input(args.file)
    snap = capture(repo, code["paths"], code["base"])
    if not snap["patch"]:
        raise ValueError("当前轮还没有可送审的代码差异。")
    n = code["reviews"]
    label = ("A","C","E","G")[n]
    folder = code_dir(state)
    rfile = evidence(root, state, folder, "Codex-" + label + "-处理和验证", report)
    pfile = evidence(root, state, folder, label + "-完整代码差异", snap["patch"], ".patch")
    code.update({"snapshot":snap["id"], "patch":pfile, "report":rfile})
    code["materials"].extend([rfile, pfile])
    same = not first and code["review"]["snapshot"] == snap["id"]
    consensus = same and code["review"]["verdict"] == args.verdict == "accept"
    if not consensus and n < 3:
        state["phase"] = "code_agy"
        return
    decision = {"round": state["round"], "consensus": consensus, "final_reviewed": same,
                "snapshot": snap["id"], "patch": pfile, "codex_report": rfile,
                "agy_last_review": code["review"], "codex_verdict": args.verdict}
    if not same:
        diff = subprocess.run(["git", "-C", str(repo), "diff", "--no-ext-diff", "--no-textconv",
                               "--binary", code["review"]["snapshot"], snap["id"]],
                              capture_output=True, check=True)
        decision["changes_since_review"] = evidence(root, state, folder, "最后审查后实际改动",
                                                     diff.stdout.decode("utf-8", "backslashreplace"), ".patch")
    open_gate(root, state, "human_code", decision)


def reset_code_cycle(state):
    code = state["code"]
    code.update({"cycle": code["cycle"] + 1, "reviews": 0, "materials": []})
    code.pop("review", None)
    state["phase"] = "code_a"


def commit_step(root, state):
    code = state["code"]
    repo = Path(code["repo"])
    gate = state["gate"]
    verify_branch(repo, code)
    if head(repo) == code["base"] and capture(repo, code["paths"], code["base"])["id"] != gate["snapshot"]:
        note = evidence(root, state, "人工复核", "批准版本已变化", "提交前发现代码已改变。重新送审当前轮。")
        code["feedback"].append(note)
        reset_code_cycle(state)
        state["gate"] = None
        save(root, state)
        raise ValueError("代码已变化，原批准失效，请重新送审当前轮。")
    sha = commit_approved(repo, code["paths"], code["base"], gate["snapshot"], state["message"])
    record = {"round": state["round"], "commit": sha, "repo": str(repo), "approval": gate["version"]}
    evidence(root, state, code_dir(state), "本地提交", wr_json(record), ".json")
    state["commits"].append(record)
    state["gate"] = None
    state.pop("code")
    state.pop("message")
    if state["round"] < len(state["rounds"]):
        state["round"] += 1
        state["phase"] = "round_ready"
    else:
        state["phase"] = "done"


def decide(root, state, args):
    gate = state["gate"]
    if args.version != gate["version"]:
        raise ValueError("批准编号与当前送审版本不一致，请查看当前进度。")
    is_plan = state["phase"] == "human_plan"
    if args.command == "reject":
        feedback = read_input(args.file)
        ref = evidence(root, state, "人工复核", "人工退回", f"送审编号 {args.version}\n\n{feedback}")
        if is_plan:
            state["plan_feedback"].extend([gate["candidate"], gate["review"], ref])
            state["discussion"] += 1
            state["plan"] = {}
            state["conversation"] = None
            state.pop("rounds", None)
            state["phase"] = "plan_a"
        else:
            state["code"]["feedback"].extend([gate["patch"], gate["agy_last_review"]["report"], ref])
            reset_code_cycle(state)
        state["gate"] = None
        return
    message = (args.message or "").strip()
    if is_plan:
        verify_candidate(root, state)
    elif not message:
        raise ValueError("代码批准需要符合本仓规则的提交说明 --message。")
    evidence(root, state, "人工复核", "人工通过", wr_json({
        "version": args.version, "gate": gate, "message": message}), ".json")
    if is_plan:
        state["round"] = 1
        state["phase"] = "round_ready"
        state["gate"] = None
    else:
        state["message"] = message
        state["phase"] = "committing"
        save(root, state)
        commit_step(root, state)


COMMAND_PHASES = {
    "write": ("plan_a","plan_c"), "propose": ("plan_e","plan_final"),
    "agy": ("plan_b","plan_d","plan_f","plan_vote","code_agy"),
    "approve": ("human_plan","human_code"), "reject": ("human_plan","human_code"),
    "begin-round": ("round_ready",), "extend": ("code_a","code_reply"),
    "deliver": ("code_a","code_reply"), "commit": ("committing",),
}


def parse_args(argv):
    p = argparse.ArgumentParser(description="Codex 和 Antigravity 的需求讨论、代码复核与本地提交。")
    p.add_argument("--run", help="启动目录下对应的需求协作目录")
    sub = p.add_subparsers(dest="command", required=True)
    init = sub.add_parser("init", help="设置本技能使用的 Codex 和 Antigravity 命令行位置")
    init.add_argument("--codex-dir", required=True, help="Codex 命令行安装目录")
    init.add_argument("--antigravity-dir", required=True, help="Antigravity 命令行安装目录")
    for command in ("start", "status", *COMMAND_PHASES):
        cmd = sub.add_parser(command)
        if command in ("start","write","propose","reject","deliver"):
            cmd.add_argument("--file", required=True, help="UTF-8 正文文件")
        if command == "start":
            cmd.add_argument("--title", required=True)
            cmd.add_argument("--new", action="store_true")
        if command == "propose":
            cmd.add_argument("--report", required=True)
            cmd.add_argument("--round", action="append", required=True)
        if command in ("approve","reject"):
            cmd.add_argument("--version", required=True)
        if command == "approve":
            cmd.add_argument("--message")
        if command == "begin-round":
            cmd.add_argument("--repo", help="实际编码的同仓工作区")
        if command in ("begin-round","extend"):
            cmd.add_argument("--path", action="append", required=True)
        if command == "deliver":
            cmd.add_argument("--verdict", choices=["accept","revise"])
    return p.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.command == "init":
        init_agent_paths(args)
        return 0
    if args.command == "start":
        start(args)
        return 0
    if not args.run:
        raise ValueError("请用 --run 指定已存在的需求目录。")
    root = Path(args.run).resolve()
    if root.parent.name != ARCHIVE or not (root / STATE).is_file():
        raise ValueError("找不到指定需求的进度文件。")
    with workflow_lock(root):
        state = json.loads(content(root, STATE))
        phase, command = state["phase"], args.command
        if command == "status":
            show(root, state)
            return 0
        if phase not in COMMAND_PHASES[command]:
            raise ValueError(f"当前步骤 {phase} 只接受：{ACTIONS[phase]}")
        if command == "write":
            label = "A" if phase == "plan_a" else "C"
            state["plan"][label] = evidence(root, state, plan_dir(state), "Codex-" + label, read_input(args.file))
            state["phase"] = "plan_b" if phase == "plan_a" else "plan_d"
        elif command == "propose":
            offer(root, state, args)
            state["candidate_hash"] = digest(content(root, state["plan"]["candidate"]))
        elif command == "agy":
            if "candidate" in state["plan"]:
                verify_candidate(root, state)
            agy_step(root, state)
        elif command == "begin-round":
            begin_round(root, state, args)
        elif command == "extend":
            extend_round(root, state, args)
        elif command == "deliver":
            deliver(root, state, args)
        elif command in ("approve","reject"):
            decide(root, state, args)
        else:
            commit_step(root, state)
        save(root, state)
        show(root, state)
        return 0


if __name__ == "__main__":
    for output in (sys.stdout, sys.stderr):
        if hasattr(output, "reconfigure"):
            output.reconfigure(encoding="utf-8")
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
