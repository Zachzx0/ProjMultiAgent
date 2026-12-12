"""Exercise the public CLI with offline test doubles in temporary projects."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / ".agents/skills/agent-cli/scripts/agent_cli.py"


def fake_agy(message, mode):
    prompt = json.loads(message)["message"]["content"]
    settings = json.loads(sys.argv[sys.argv.index("--settings") + 1])
    if "command(*)" not in settings["permissions"]["deny"]:
        raise RuntimeError("missing restriction")

    result = {"status": "SUCCESS", "conversation_id": "offline",
              "structured_output": {"text": prompt, "verdict": "revise"}}
    event = json.dumps({"event": "result", "result": result})
    if mode == "duplicate":
        print(event)
    elif mode == "tool":
        print(json.dumps({"event": "step_update", "step_update": {"tool_name": "command"}}))

    print(event)


def fake_cli(mode):
    message = sys.stdin.buffer.read().decode("utf-8")
    if mode == "text":
        data = [message, sys.argv[3:], list(os.listdir()), os.getenv("UNRELATED_SECRET"), os.getenv("FAKE_OPTION")]
        print(json.dumps(data))
    elif mode == "json":
        print(json.dumps({"text": message, "verdict": "accept"}))
    elif mode == "fail":
        print(message, file=sys.stderr)
        sys.exit(7)
    elif mode == "slow":
        time.sleep(4)
    elif mode == "bad":
        print('{"text": "no verdict"}')
    else:
        fake_agy(message, mode)


class CliTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="cli test ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.packet = self.root / "输入.txt"
        self.packet.write_text("仅本段 $HOME & | ; 中文", encoding="utf-8")
        self.route = ["demo", "--task", "review-1", "--input", str(self.packet), "--purpose", "review"]
        self.env = dict(os.environ, UNRELATED_SECRET="excluded", FAKE_OPTION="allowed")

    def call(self, *args, code=0):
        command = [sys.executable, "-B", str(SCRIPT), *args]
        process = subprocess.run(command, capture_output=True, env=self.env, cwd=self.root, timeout=20)
        self.assertEqual(process.returncode, code, (process.stdout, process.stderr))
        return json.loads(process.stdout)

    def register(self, mode, protocol="text", name="demo", timeout=8):
        args = ["-B", str(Path(__file__).resolve()), "--fake", mode]
        if protocol == "agy-stream":
            args.extend(["--model", "{model}"])

        template = {"name": name, "schema": "agent-cli/v1", "args": args, "protocol": protocol,
                    "timeout": timeout, "env": ["FAKE_OPTION"]}
        source = self.root / (name + ".json")
        source.write_text(json.dumps(template), encoding="utf-8")
        return self.call("init", "--cli", name + "=" + sys.executable, "--plugin", name + "=" + str(source))

    def run_previewed(self, *extra, code=0):
        args = self.route + list(extra)
        preview = self.call("preview", *args)
        self.assertFalse(Path(preview["candidate"]).exists())
        self.assertNotIn("中文", json.dumps(preview, ensure_ascii=False))
        return self.call("run", *args, "--approved", preview["signature"], code=code)

    def test_batch_create_and_fetch_only_selected_plugins(self):
        args = ["init", "--cli", "agy=" + sys.executable, "--cli", "plain=" + sys.executable]
        self.assertEqual(self.call(*args)["registered"], ["agy", "plain"])
        self.assertEqual(self.call(*args)["updated"], [])
        plugins = self.call("list")["plugins"]
        self.assertEqual([p["protocol"] for p in plugins], ["agy-stream", "text"])
        self.assertTrue(plugins[0]["needs_model"])
        self.assertFalse(plugins[1]["needs_model"])

    def test_invalid_batch_and_traversal_never_register(self):
        for invalid in ("../escape", "a/b", "CON", "a:b", "nul"):
            self.call("init", "--cli", "ok=" + sys.executable, "--cli", invalid + "=" + sys.executable, code=1)

        self.assertEqual(self.call("list")["plugins"], [])

    def test_text_candidate_empty_cwd_and_filtered_environment(self):
        self.register("text")
        workspace = self.root / "novels" / "story"
        workspace.mkdir(parents=True)
        result = self.run_previewed("--workspace", str(workspace))
        path = Path(result["candidate"])
        self.assertTrue(path.is_relative_to(workspace / ".agent-cli/candidates"))
        report = json.loads(path.read_bytes())
        self.assertEqual(report["status"], "unverified")
        self.assertEqual(json.loads(report["text"]), [self.packet.read_text(encoding="utf-8"), [], [], None, "allowed"])
        self.assertNotIn("text", result)

        previous = path.read_bytes()
        self.call("run", *self.route, "--workspace", str(workspace), "--approved", report["signature"], code=1)
        self.assertEqual(path.read_bytes(), previous)

    def test_changed_content_provider_or_task_invalidates_preview(self):
        self.register("text")
        self.register("json", "json", name="second")
        token = self.call("preview", *self.route)["signature"]
        self.call("run", "second", *self.route[1:], "--approved", token, code=1)
        self.call("run", *self.route, "--task", "new", "--approved", token, code=1)
        self.call("run", *self.route, "--required", "--approved", token, code=1)
        self.packet.write_text("changed", encoding="utf-8")
        self.call("run", *self.route, "--approved", token, code=1)
        self.assertFalse((self.root / ".agent-cli/candidates").exists())

    def test_changed_plugin_requires_new_preview(self):
        self.register("text")
        token = self.call("preview", *self.route)["signature"]
        self.assertEqual(self.call("init", "--cli", "demo")["updated"], [])
        self.register("json", "json", name="alternate")
        alternate = self.root / "alternate.json"
        data = json.loads(alternate.read_bytes())
        data["name"] = "demo"
        alternate.write_text(json.dumps(data), encoding="utf-8")
        self.call("init", "--cli", "demo", "--plugin", "demo=" + str(alternate), code=1)
        self.call("init", "--cli", "demo=" + sys.executable, "--replace")
        self.call("run", *self.route, "--approved", token, code=1)

    def test_concurrent_request_cannot_start_twice(self):
        self.register("text")
        preview = self.call("preview", *self.route)
        target = Path(preview["candidate"])
        target.parent.mkdir(parents=True)
        lock = target.with_suffix(".lock")
        lock.touch()
        result = self.call("run", *self.route, "--approved", preview["signature"], code=1)
        self.assertIn("already in progress", result["reason"])
        self.assertTrue(lock.exists())
        self.assertFalse(target.exists())

    def test_model_and_agy_result(self):
        self.register("agy", "agy-stream")
        self.call("preview", *self.route, code=1)
        result = self.run_previewed("--model", "example-model")
        self.assertEqual(result["verdict"], "revise")
        report = json.loads(Path(result["candidate"]).read_bytes())
        self.assertIn("中文", report["text"])
        self.assertEqual(report["model"], "example-model")

    def test_tool_and_duplicate_events_rejected(self):
        for mode in ("tool", "duplicate"):
            self.register(mode, "agy-stream", name=mode)
            self.route[0] = mode
            result = self.run_previewed("--model", "model", "--required", code=1)
            self.assertEqual(result["status"], "blocked")

    def test_structured_and_malformed_reports(self):
        self.register("json", "json")
        self.assertEqual(self.run_previewed()["verdict"], "accept")
        self.register("bad", "json", name="broken")
        self.route[0] = "broken"
        self.assertEqual(self.run_previewed(code=1)["status"], "optional_failed")

    def test_timeout_failure_and_restricted_input(self):
        self.register("slow", timeout=1)
        result = self.run_previewed("--required", code=1)
        self.assertEqual(result["reason"], "CLI timeout")
        self.register("fail", name="other")
        self.route[0] = "other"
        failure = self.run_previewed(code=1)
        self.assertEqual(failure["status"], "optional_failed")
        self.assertNotIn("中文", json.dumps(failure, ensure_ascii=False))
        for payload in ("-----BEGIN PRIVATE KEY-----", "a" * 131073, ""):
            self.packet.write_text(payload, encoding="utf-8")
            self.call("preview", *self.route, code=1)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--fake"]:
        fake_cli(sys.argv[2])
    else:
        unittest.main()
