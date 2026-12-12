"""Translate between a selected CLI protocol and a candidate report."""
import json

from cli_registry import require


def structured_report(value):
    require(isinstance(value, dict), "expected JSON object")
    require(value.get("verdict") in ("accept", "revise"), "missing or invalid verdict")
    return {"text": value.get("text"), "verdict": value["verdict"]}


def agy_request(prompt):
    actions = ("read_file", "write_file", "command", "read_url", "execute_url", "mcp")
    settings = {"permissions": {"deny": [action + "(*)" for action in actions]}}
    schema = {
        "type": "object",
        "properties": {"text": {"type": "string"}, "verdict": {"type": "string", "enum": ["accept", "revise"]}},
        "required": ["text", "verdict"],
    }
    flags = ["--mode", "plan", "--disable-slash-commands", "--settings", json.dumps(settings),
             "--json-schema", json.dumps(schema), "--input-format", "stream-json",
             "--output-format", "stream-json", "--print-timeout", "10m"]
    content = "只依据附带材料作答，禁止调用工具。完整候选或复核意见写入 text，verdict 选 accept 或 revise。\n\n" + prompt
    message = {"event": "user", "message": {"content": content}}
    return flags, json.dumps(message, ensure_ascii=False) + "\n"


def agy_report(output):
    results = []
    for line in output.splitlines():
        if line.strip():
            event = json.loads(line)
            require(isinstance(event, dict), "invalid agy event")
            if event.get("event") == "result":
                results.append(event.get("result"))
            elif event.get("event") == "step_update":
                step = event.get("step_update") or {}
                require(isinstance(step, dict), "invalid agy step")
                require(not step.get("tool_info") and not step.get("tool_name"), "unexpected agy tool use")

    require(len(results) == 1 and isinstance(results[0], dict), "expected one agy result")
    record = results[0]
    require(record.get("status") == "SUCCESS", "agy did not succeed")
    conversation = record.get("conversation_id")
    require(isinstance(conversation, str) and conversation.strip(), "missing agy conversation")
    return structured_report(record.get("structured_output"))


def encode(plugin, model, prompt):
    args = plugin["args"]
    if "{model}" in args:
        require(model and not model.startswith("-") and not any(char.isspace() for char in model),
                "provide an explicit --model")
    else:
        require(not model, "plugin does not take a model")

    command = [plugin["executable"]]
    for arg in args:
        if arg == "{model}":
            arg = model

        command.append(arg)

    if plugin["protocol"] == "agy-stream":
        flags, prompt = agy_request(prompt)
        command.extend(flags)

    return command, prompt.encode("utf-8")


def decode(protocol, raw):
    output = raw.decode("utf-8-sig")
    if protocol == "agy-stream":
        report = agy_report(output)
    elif protocol == "json":
        report = structured_report(json.loads(output))
    else:
        report = {"text": output, "verdict": None}

    require(isinstance(report["text"], str) and report["text"].strip(), "empty report")
    return report
