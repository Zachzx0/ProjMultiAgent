"""Register local CLI adapters and route a bounded request to one of them."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile

import cli_protocols
import cli_registry
from cli_registry import require


MAX_INPUT = 128 * 1024
MAX_OUTPUT = 2 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def packet(path):
    require(path.is_file(), "expected a selected input file")
    require(not path.name.lower().startswith(".env"), "environment files are not input packets")
    with path.open("rb") as stream:
        data = stream.read(MAX_INPUT + 1)

    require(len(data) <= MAX_INPUT, "input exceeds 128 KiB, select a smaller excerpt")
    prompt = data.decode("utf-8-sig")
    require(prompt.strip() and "\x00" not in prompt, "expected nonempty UTF-8 text")
    require("PRIVATE KEY-----" not in prompt, "remove private material")
    return prompt


def prepare(options):
    task = cli_registry.identifier(options.task)
    plugin = cli_registry.registered(options.provider)
    prompt = packet(options.input)
    command, payload = cli_protocols.encode(plugin, options.model, prompt)
    stat = Path(command[0]).stat()
    details = {
        "task": task, "provider": plugin["name"], "model": options.model, "purpose": options.purpose,
        "required": options.b_required, "protocol": plugin["protocol"], "executable": command[0],
        "plugin_sha256": digest(encode_json(plugin)), "input_bytes": len(payload), "input_sha256": digest(payload),
    }
    binding = [details, command, stat.st_size, stat.st_mtime_ns, str(options.workspace.resolve())]
    signature = digest(encode_json(binding))
    target = cli_registry.local_path(options.workspace, "candidates", task, plugin["name"] + "-" + signature + ".json")
    return {**details, "signature": signature, "candidate": str(target)}, plugin, command, payload


def stop_child(process):
    # A Windows venv launcher can own a second process holding the working directory.
    if process.poll() is None:
        try:
            if os.name == "nt":
                taskkill = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
                subprocess.run([str(taskkill), "/T", "/F", "/PID", str(process.pid)], timeout=5,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            else:
                os.killpg(process.pid, signal.SIGKILL)
        finally:
            if process.poll() is None:
                process.kill()

            process.wait()


def run_process(plugin, command, isolated, source, output):
    with subprocess.Popen(command, cwd=isolated, stdin=source, stdout=output, stderr=subprocess.DEVNULL,
                          start_new_session=os.name != "nt", shell=False, env=cli_registry.environment(plugin)) as process:
        try:
            code = process.wait(timeout=plugin["timeout"])
        finally:
            stop_child(process)

    require(code == 0, f"CLI exited with code {code}")


def invoke(plugin, command, payload):
    # A file-backed stdin keeps the timeout effective even if the client never reads input.
    with tempfile.TemporaryDirectory(prefix="agent-cli-") as isolated, tempfile.TemporaryFile() as output:
        with tempfile.TemporaryFile() as source:
            source.write(payload)
            source.seek(0)
            run_process(plugin, command, isolated, source, output)

        output.seek(0)
        raw = output.read(MAX_OUTPUT + 1)

    require(len(raw) <= MAX_OUTPUT, "report exceeds 2 MiB")
    return cli_protocols.decode(plugin["protocol"], raw)


def request_candidate(details, plugin, command, payload):
    target = Path(details["candidate"])
    target.parent.mkdir(parents=True, exist_ok=True)
    lock = target.with_suffix(".lock")
    try:
        lock.touch(exist_ok=False)
    except FileExistsError as exc:
        raise ValueError("request already in progress, check task state") from exc

    try:
        require(not target.exists(), "candidate already exists, inspect it before retrying")
        report = invoke(plugin, command, payload)
        candidate = encode_json({**details, **report, "status": "unverified"})

        with target.open("xb") as stream:
            stream.write(candidate)
    finally:
        lock.unlink(missing_ok=True)

    return {"status": "candidate", "task": details["task"], "provider": details["provider"],
            "candidate": str(target), "sha256": digest(candidate), "verdict": report["verdict"]}


def execute(options):
    details, plugin, command, payload = prepare(options)
    if options.action == "preview":
        result = {"status": "preview", **details, "args": plugin["args"], "env_names": plugin["env"]}
    else:
        require(options.approved == details["signature"], "approval mismatch, preview again")
        result = request_candidate(details, plugin, command, payload)

    return result


def routing_args(parser):
    parser.add_argument("provider")
    parser.add_argument("--task", required=True)
    parser.add_argument("--purpose", choices=("plan", "draft", "review"), required=True)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--workspace", type=Path, default=Path.cwd())
    parser.add_argument("--model", default="")
    parser.add_argument("--required", dest="b_required", action="store_true")


def arguments():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    actions = parser.add_subparsers(dest="action", required=True)
    init = actions.add_parser("init", allow_abbrev=False)
    init.add_argument("--cli", action="append", required=True, metavar="NAME[=EXE]")
    init.add_argument("--plugin", action="append", default=[], metavar="NAME=TEMPLATE")
    init.add_argument("--replace", dest="b_replace", action="store_true")
    actions.add_parser("list")
    routing_args(actions.add_parser("preview", allow_abbrev=False))
    run = actions.add_parser("run", allow_abbrev=False)
    routing_args(run)
    run.add_argument("--approved", required=True)
    return parser.parse_args()


def dispatch(options):
    if options.action == "init":
        result = cli_registry.initialize(options)
    elif options.action == "list":
        result = cli_registry.inventory()
    else:
        result = execute(options)

    return result


def failure(options, reason):
    state = "blocked"
    if options.action in ("preview", "run"):
        if not options.b_required:
            state = "optional_failed"

    return {"status": state, "provider": getattr(options, "provider", ""), "task": getattr(options, "task", ""),
            "reason": reason}


def main():
    options = arguments()
    code = 0
    try:
        response = dispatch(options)
    except subprocess.TimeoutExpired:
        response = failure(options, "CLI timeout")
        code = 1
    except (OSError, UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        response = failure(options, type(exc).__name__)
        code = 1
    except ValueError as exc:
        response = failure(options, str(exc))
        code = 1

    sys.stdout.buffer.write(encode_json(response) + b"\n")
    return code


if __name__ == "__main__":
    sys.exit(main())
