#!/usr/bin/env python3
"""Local html-animation exchange tools. No imports from another Skill."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
import subprocess
from pathlib import Path, PurePosixPath
import yaml

SKILL = "html-animation"
SCHEMA = "html-animation-handoff/v2"
INTAKE_SCHEMA = "html-animation-intake/v2"
VERSION = 2
ROOT_NAME = "animations"
MANIFEST = "run-manifest.yaml"
RECEIPT_FIELDS = ["schema","status","task_id","outputs","chain_versions","render_modes","semantic_frame_ids","validation_refs","open_findings","failure_signatures","blockers","next_action"]
ROOTS = {"code-analysis": "code-analyses", "novel": "novels", "html-animation": "animations"}
HEADERS = {"code-analysis": ("analysis.json", 2), "novel": ("project.yaml", 3),
           "html-animation": ("run-manifest.yaml", 2)}
CAPABILITIES = {"code-analysis": {"inventory", "syntax", "chains", "diagrams"},
                "novel": {"outline", "packet", "chapter", "review", "research"},
                "html-animation": {"analyze", "render", "validate"}}


class ExchangeError(ValueError):
    pass


def require(test, message):
    if not test:
        raise ExchangeError(message)


def read(path):
    path = Path(path)
    value = json.loads(path.read_text(encoding="utf-8-sig")) if path.suffix == ".json" else yaml.safe_load(path.read_text(encoding="utf-8-sig"))
    require(isinstance(value, dict), f"object required: {path.name}")
    return value


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def canonical(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def inside(root, relative, exists=True):
    require(isinstance(relative, str) and relative and "\\" not in relative, "invalid relative path")
    part = PurePosixPath(relative)
    require(not part.is_absolute() and ".." not in part.parts and ":" not in relative, "path_escape")
    root = Path(root).resolve()
    candidate = (root / relative).resolve()
    require(candidate.is_relative_to(root) and candidate != root, "path_escape")
    if exists:
        require(candidate.is_file(), f"missing_artifact: {relative}")
    return candidate


def _resolve_ref(root, ref):
    require(isinstance(ref, dict), "reference must be an object")
    path = inside(root, ref.get("path"))
    expected = ref.get("sha256", ref.get("hash", ""))
    require(isinstance(expected, str) and re.fullmatch(r"[a-f0-9]{64}", expected) is not None, "invalid_sha256")
    return path, expected


def check_ref(root, ref):
    path, expected = _resolve_ref(root, ref)
    require(digest(path) == expected, f"hash_mismatch: {ref['path']}")
    return path


def workspace(root):
    root = Path(root).resolve()
    for ancestor in root.parents:
        for header, version in HEADERS.values():
            marker = ancestor / header
            if marker.is_file():
                candidate = read(marker)
                require(not (candidate.get("run_id") and candidate.get("schema_version") in {1, 2, 3}), "nested Skill workspace forbidden")
    data = read(root / MANIFEST)
    require(type(data.get("schema_version")) is int and data.get("schema_version") == VERSION,
            f"unsupported_workspace_version: expected {VERSION}; create a new run; old data was not changed")
    require(bool(data.get("run_id")), "run_id required")
    return data


def check_layout(root, project):
    root, project = Path(root).resolve(), Path(project).resolve()
    require(root.parent == project / ROOT_NAME, f"workspace must be a direct child of {ROOT_NAME}")
    workspace(root)
    return root


def _external_root(project, ref, receiver=None):
    require(isinstance(ref, dict), "invalid external reference")
    skill = ref.get("source_skill")
    require(skill in ROOTS and skill != receiver, "invalid source_skill")
    project = Path(project).resolve()
    root_name = ref.get("workspace")
    require(isinstance(root_name, str), "external workspace required")
    parts = PurePosixPath(root_name).parts
    require(len(parts) == 2 and parts[0] == ROOTS[skill] and parts[1] not in {".", ".."}, "invalid external workspace")
    # Resolve symlinks/junctions as well as lexical traversal.
    root = (project / root_name).resolve()
    require(root.parent == project / ROOTS[skill], "external workspace escape")
    filename, version = HEADERS[skill]
    meta = read(root / filename)
    require(meta.get("schema_version") == version and meta.get("run_id") == ref.get("source_run_id"),
            "external run/version mismatch")
    return root


def external(project, ref, receiver=None):
    return check_ref(_external_root(project, ref, receiver), ref)


def receipt(root, value):
    workspace(root)
    require(value.get("schema") == SCHEMA, "wrong_receipt_schema")
    require(set(RECEIPT_FIELDS).issubset(value), "missing_receipt_fields")
    require(value.get("status") in {"completed", "blocked", "failed", "needs_input"}, "invalid_receipt_status")
    require(isinstance(value.get("task_id"), str) and bool(value["task_id"]), "task_id required")
    require(isinstance(value.get("outputs"), list), "outputs must be a list")
    if value["status"] == "completed":
        require(bool(value["outputs"]), "completed receipt requires outputs")
    for ref in value["outputs"]:
        check_ref(root, ref)
    require(isinstance(value.get("blockers"), list), "blockers must be a list")
    require(value["status"] != "completed" or not value["blockers"], "completed receipt has blockers")
    domain_receipt(root, value)
    return {"status": value["status"], "task_id": value["task_id"], "output_count": len(value["outputs"]),
            "blocker_count": len(value["blockers"]), "next_action": value["next_action"]}


def intake(root, project, value):
    meta = workspace(root)
    check_layout(root, project)
    require(value.get("schema") == INTAKE_SCHEMA, "wrong_intake_schema")
    require(value.get("capability") in CAPABILITIES[SKILL], "unsupported capability")
    require(value.get("required") in (True, False) and type(value.get("required")) is bool, "required must be boolean")
    for key in ("call_id", "root_run_id", "parent_call_id", "objective"):
        require(isinstance(value.get(key), str) and bool(value[key]), f"{key} required")
    require(re.fullmatch(r"[A-Za-z0-9_-]{1,100}", value["call_id"]) is not None, "invalid call_id")
    require(isinstance(value.get("parameters"), dict) and isinstance(value.get("authorization"), dict), "parameters/authorization required")
    refs = value.get("inputs")
    require(isinstance(refs, list) and refs, "nonempty inputs required")
    for ref in refs:
        external(project, ref, receiver=SKILL)
        require(isinstance(ref.get("selectors"), list) and ref["selectors"], "selectors required")
    # The first frame is the original caller. len(ancestry) equals the new edge depth.
    ancestry = value.get("ancestry")
    require(isinstance(ancestry, list) and 1 <= len(ancestry) <= 3, "invocation_depth_exceeded")
    signature = canonical({"skill": SKILL, "capability": value["capability"],
                           "inputs": [(r["source_skill"], r["sha256"], r["selectors"]) for r in refs],
                           "parameters": value["parameters"]})
    seen = set()
    for frame in ancestry:
        require(isinstance(frame, dict) and frame.get("skill") in ROOTS and frame.get("run_id")
                and frame.get("capability") and frame.get("signature"), "invalid ancestry")
        key = (frame["skill"], frame["run_id"], frame["capability"])
        require(key not in seen and frame["signature"] != signature, "invocation_cycle")
        require(key != (SKILL, meta["run_id"], value["capability"]), "invocation_cycle")
        seen.add(key)
    return {"status": "accepted", "signature": signature, "depth": len(ancestry),
            "target_skill": SKILL, "target_run_id": meta["run_id"],
            "capability": value["capability"]}


def external_result(root, project, value):
    """Caller-owned result. Foreign receipt remains its native type."""
    workspace(root)
    state = read(inside(root, "state/exchange.json"))
    bound_calls = [r for r in state["calls"] if r.get("path") == value.get("call_path")]
    require(len(bound_calls) == 1, "outbound call is not registered")
    call = read(check_ref(root, bound_calls[0]))
    require(call.get("schema") == SKILL + "-call/v" + str(VERSION), "wrong_call_schema")
    require(type(call.get("required")) is bool, "call required must be boolean")
    require(call.get("call_id") == value.get("call_id"), "result call mismatch")
    for ref in call.get("inputs", []):
        external(project, ref)
    ref = value.get("receipt")
    require(ref.get("source_skill") == call.get("target_skill"), "result skill mismatch")
    path = external(project, ref)
    native = read(path)
    expected = {"code-analysis": "code-analysis-handoff/v2", "novel": "novel-handoff/v3",
                "html-animation": "html-animation-handoff/v2"}[ref["source_skill"]]
    require(native.get("schema") == expected, "foreign receipt schema mismatch")
    require(native.get("status") in {"completed", "blocked", "failed", "needs_input"}, "invalid foreign status")
    target_root = (Path(project).resolve() / ref["workspace"]).resolve()
    for output in native.get("outputs", []):
        check_ref(target_root, output)
    require(native.get("status") != "completed" or native.get("outputs"), "empty completed result")
    require(value.get("signature") == call.get("signature") and bool(value.get("signature")), "result input signature mismatch")
    require(native.get("call_id") == call["call_id"] and native.get("input_signature") == call["signature"], "foreign receipt is not bound to this call")
    if native["status"] == "completed":
        require(not native.get("blockers"), "foreign completed receipt has blockers")
    # Invoke the target's own public validator, without importing its implementation.
    targets = {"code-analysis": ("multi-agent-code-analysis", "analysis_exchange.py"),
               "novel": ("multi-agent-novel", "novel_exchange.py"),
               "html-animation": ("html-logic-animation", "animation_exchange.py")}
    folder, script = targets[ref["source_skill"]]
    entrypoint = Path(__file__).resolve().parents[2] / folder / "scripts" / script
    validation = subprocess.run([sys.executable, str(entrypoint), "receipt", str(target_root), "--request", str(path)],
                                capture_output=True, text=True, encoding="utf-8", timeout=30)
    require(validation.returncode == 0, "target native receipt validation failed")
    return {"status": "accepted" if native["status"] == "completed" else ("blocked" if call["required"] else "optional_failed"),
            "call_id": call["call_id"]}


def pointer(value, selector):
    require(selector.startswith("/"), "JSON pointer must start with /")
    for key in selector[1:].split("/"):
        key = key.replace("~1", "/").replace("~0", "~")
        value = value[int(key)] if isinstance(value, list) else value[key]
    return value


def _select_jsonl(text, selectors):
    # Retain matching rows only. A row may match the same key in several columns.
    require(all(s.startswith("id:") for s in selectors), "JSONL requires id: selector")
    matches = {s[3:]: [] for s in selectors}

    for line in text.splitlines():
        if line.strip():
            row = json.loads(line)
            fields = (row.get("id"), row.get("symbol"), row.get("source_path"))
            for key in {value for value in fields if isinstance(value, str)}:
                if key in matches:
                    matches[key].append(row)

    require(all(matches.values()), "selector not found")
    return {"id:" + key: rows for key, rows in matches.items()}


def _select_document(text, suffix, selectors):
    if suffix == ".jsonl":
        selected = _select_jsonl(text, selectors)
    else:
        if suffix == ".json":
            document = json.loads(text)
        else:
            document = yaml.safe_load(text)

        selected = {s: pointer(document, s) for s in selectors}

    return selected


def _select_many(text, suffix, selectors):
    selected = {}
    lines = None
    structured = []

    for selector in dict.fromkeys(selectors):
        if selector.startswith("lines:"):
            if lines is None:
                lines = text.splitlines()

            start, end = map(int, selector[6:].split("-"))
            require(1 <= start <= end <= len(lines), "invalid line selection")
            selected[selector] = "\n".join(lines[start - 1:end])
        elif selector.startswith("anchor:"):
            anchor = "<!-- id:" + selector[7:] + " -->"
            require(text.count(anchor) == 1, "missing or ambiguous anchor")
            selected[selector] = text.split(anchor, 1)[1].split("<!-- id:", 1)[0].strip()
        else:
            structured.append(selector)

    if structured:
        selected.update(_select_document(text, suffix, structured))

    return selected


def select(path, selector):
    text = Path(path).read_text(encoding="utf-8-sig")
    return _select_many(text, Path(path).suffix, [selector])[selector]


def _registered_grants(root, project):
    registered = read(inside(root, "state/exchange.json"))
    grants = []
    for entry in registered["inputs"]:
        accepted = read(check_ref(root, entry))
        intake(root, project, accepted)
        grants.extend(accepted["inputs"])

    return grants


def _check_grant(grants, ref, selector):
    keys = ("source_skill", "source_run_id", "workspace", "path", "sha256")
    matching = (g for g in grants if all(g.get(k) == ref.get(k) for k in keys))
    require(any(selector in g["selectors"] for g in matching), "external query has no registered intake grant")


def _query_groups(root, project, queries):
    # Keep grants local to one request. Authorization is per selector, even on a repeated ref.
    grants = None
    groups = {}
    for index, item in enumerate(queries):
        ref = item["ref"]
        selector = item["selector"]
        require(isinstance(ref, dict), "reference must be an object")
        require(isinstance(selector, str), "selector must be a string")
        if "source_skill" in ref:
            require(selector in ref.get("selectors", []), "selector outside external read grant")
            if grants is None:
                grants = _registered_grants(root, project)

            _check_grant(grants, ref, selector)

        identity = {key: value for key, value in ref.items() if key != "selectors"}
        groups.setdefault(canonical(identity), []).append(index)

    return groups.values()


def _select_verified(root, project, ref, selectors):
    if "source_skill" in ref:
        root = _external_root(project, ref)

    path, expected = _resolve_ref(root, ref)
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == expected, f"hash_mismatch: {ref['path']}")

    # Decode exactly the bytes we checked, preserving read_text's universal newlines.
    text = raw.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
    return _select_many(text, path.suffix, selectors)


def _query_values(root, project, queries):
    values = [None] * len(queries)
    for indices in _query_groups(root, project, queries):
        ref = queries[indices[0]]["ref"]
        selectors = [queries[i]["selector"] for i in indices]
        selected = _select_verified(root, project, ref, selectors)

        for index, selector in zip(indices, selectors):
            values[index] = {"path": ref["path"], "selector": selector, "value": selected[selector]}

    return values


def query(root, project, request):
    workspace(root)
    require(isinstance(request.get("queries"), list) and request["queries"], "queries required")
    values = _query_values(root, project, request["queries"])
    body = json.dumps(values, ensure_ascii=False, separators=(",", ":"))
    signature = canonical(request["queries"])
    cursor = request.get("cursor")
    offset = 0
    if cursor:
        require(cursor.get("signature") == signature, "cursor input mismatch")
        offset = cursor["offset"]
    budget = request.get("max_chars", 6000)
    require(type(budget) is int and 256 <= budget <= 24000, "max_chars must be 256..24000")
    require(type(offset) is int and 0 <= offset <= len(body), "invalid cursor")
    end = min(offset + budget, len(body))
    return {"content_fragment": body[offset:end], "next_cursor": {"signature": signature, "offset": end} if end < len(body) else None,
            "remaining_chars": len(body) - end, "measurement": "characters_not_tokens"}


def emit(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    require(not path.exists(), "refuse overwrite: choose a new version")
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def compose(root, request):
    """Insert existing verified artifacts without echoing them to the model."""
    workspace(root)
    path = inside(root, request["output_path"], exists=False)
    require(not path.exists(), "refuse overwrite: choose a new report version")
    require(isinstance(request.get("parts"), list) and request["parts"], "parts required")
    text = []
    for part in request["parts"]:
        require(set(part) in ({"text"}, {"ref"}, {"ref", "selector"}), "invalid composition part")
        if "text" in part:
            require(isinstance(part["text"], str), "text must be a string")
            text.append(part["text"])
        else:
            source = check_ref(root, part["ref"])
            value = select(source, part["selector"]) if "selector" in part else source.read_text(encoding="utf-8")
            check_ref(root, part["ref"])
            text.append(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write("\n\n".join(text) + "\n")
    return {"status": "produced", "artifact": {"path": request["output_path"], "sha256": digest(path)}}


def initialize(root, run_id):
    # Called only in the initializer's fresh staging area.
    workspace(root)
    for directory in ("state/handoffs", "state/inbound-calls", "state/outbound-calls", "state/external-results"):
        (Path(root) / directory).mkdir(parents=True, exist_ok=True)
    emit(Path(root) / "state/exchange.json", {"schema": SKILL + "-exchange/v" + str(VERSION),
         "run_id": run_id, "inputs": [], "calls": [], "results": [], "receipts": [],
         "budget": {"notification_soft_tokens": 200, "query_max_chars": 6000, "max_call_depth": 3}})
    domain_initialize(root)


def validate_exchange(root, project=None, final=False):
    meta = workspace(root)
    project = Path(project) if project else Path(root).resolve().parent.parent
    state = read(inside(root, "state/exchange.json"))
    require(state.get("schema") == SKILL + "-exchange/v" + str(VERSION) and state.get("run_id") == meta["run_id"], "exchange version/run mismatch")
    require(all(isinstance(state.get(k), list) for k in ("inputs", "calls", "results", "receipts")), "invalid exchange collections")
    for entry in state["inputs"]:
        intake(root, project, read(check_ref(root, entry)))
    for entry in state["receipts"]:
        receipt(root, read(check_ref(root, entry)))
    for entry in state["results"]:
        result = external_result(root, project, read(check_ref(root, entry)))
        require(result["status"] != "blocked", "required external result blocked")
    phase = meta.get("phase", meta.get("workspace_status"))
    for state_name in ("state/run-state.json", "state/run-state.yaml"):
        state_path = Path(root) / state_name
        if state_path.is_file():
            phase = read(state_path).get("phase", phase)
    for call_ref in state["calls"]:
        call = read(check_ref(root, call_ref))
        require(call.get("schema") == SKILL + "-call/v" + str(VERSION), "wrong_call_schema")
        require(call.get("target_skill") in ROOTS and call["target_skill"] != SKILL, "invalid target skill")
        require(type(call.get("required")) is bool, "call required must be boolean")
        require(call.get("signature") and call.get("call_id"), "call signature/id required")
        if (final or phase == "complete") and call["required"]:
            results = [read(check_ref(root, e)) for e in state["results"]]
            require(any(r.get("call_id") == call["call_id"] and external_result(root, project, r)["status"] == "accepted" for r in results), "required call has no accepted result")
    return {"status": "valid", "receipts": len(state["receipts"]), "inputs": len(state["inputs"])}


def domain_initialize(root):
    emit(Path(root) / "traceability.json", {"schema": "html-animation-traceability/v2", "steps": [], "lessons": [], "reports": []})


def domain_receipt(root, value):
    require(isinstance(value["chain_versions"], dict), "chain_versions must be an object")
    require(isinstance(value["render_modes"], list) and set(value["render_modes"]) <= {"2d", "3d"}, "invalid render modes")
    for ref in value["validation_refs"]:
        checked = validation_receipt(root, read(check_ref(root, ref)))
        require(value["status"] != "completed" or checked["verdict"] != "FAIL", "completed receipt includes a failed gate; return blocked")
    require(value["status"] != "completed" or not value["open_findings"], "completed receipt includes unresolved findings")


def validation_receipt(root, report):
    require(report.get("schema") == "html-animation-validation/v2", "wrong validation schema")
    for name in ("report_id", "validator_role", "criteria_set", "criteria_hash", "gate"):
        require(isinstance(report.get(name), str) and report[name], f"{name} required")
    require(re.fullmatch(r"[a-f0-9]{64}", report["criteria_hash"]) is not None, "invalid criteria hash")
    require(report["gate"] in {"G1", "G2", "G3", "G4", "G5", "G6"}, "invalid gate")
    require(report.get("verdict") in {"PASS", "PASS_WITH_WARNINGS", "FAIL"}, "invalid verdict")
    check_ref(root, report["artifact"])
    require(isinstance(report.get("checked_ids"), list) and report["checked_ids"], "checked_ids required")
    require(isinstance(report.get("evidence_refs"), list) and report["evidence_refs"], "evidence required even for PASS")
    for ref in report["evidence_refs"]:
        check_ref(root, ref)
    findings = report.get("findings", [])
    require(isinstance(findings, list), "findings must be a list")
    for finding in findings:
        require(all(finding.get(k) for k in ("criterion_id", "severity", "expected", "actual", "evidence", "reproduction", "owner", "failure_signature")), "incomplete finding")
        require(finding["severity"] in {"warning", "major", "critical"}, "invalid severity")
    severities = {f["severity"] for f in findings}
    if report["verdict"] == "PASS":
        require(not findings, "PASS contains findings")
    elif report["verdict"] == "PASS_WITH_WARNINGS":
        require(severities == {"warning"}, "warning-only verdict mismatch")
    else:
        require(bool(severities & {"major", "critical"}), "FAIL requires blocking finding")
    return report


def validate_traceability(root, final=False):
    data = read(inside(root, "traceability.json"))
    require(data.get("schema") == "html-animation-traceability/v2", "wrong traceability schema")
    lessons, reports, step_ids = {}, {}, set()
    for ref in data["reports"]:
        report = validation_receipt(root, read(check_ref(root, ref)))
        if final:
            require(report["verdict"] != "FAIL", "current validation set contains a failed report")
        require(report["report_id"] not in reports, "duplicate report ID")
        reports[report["report_id"]] = report
    for lesson in data["lessons"]:
        require(lesson["lesson_id"] not in lessons, "duplicate Lesson ID")
        check_ref(root, lesson["artifact"])
        check_ref(root, lesson["chain_ref"])
        require(lesson["render_mode"] in {"2d", "3d"}, "invalid renderer mode")
        require(lesson["semantic_frame_ids"] and len(set(lesson["semantic_frame_ids"])) == len(lesson["semantic_frame_ids"]), "invalid frame IDs")
        lessons[lesson["lesson_id"]] = lesson
    for step in data["steps"]:
        require(step["step_id"] not in step_ids, "duplicate Step ID")
        step_ids.add(step["step_id"])
        require(step.get("oracle") and step.get("scene_id"), "oracle/scene required")
        for mapping in step["mappings"]:
            lesson = lessons[mapping["lesson_id"]]
            require(mapping["frame_id"] in lesson["semantic_frame_ids"] and mapping.get("visible_ids"), "invalid frame/visible mapping")
            if final and step.get("critical"):
                matching = [reports[r] for r in mapping["report_ids"]]
                require(all(r["verdict"] != "FAIL" for r in matching), "failed step validation")
                require(any(r["gate"] == "G3" and step["step_id"] in r["checked_ids"] and r["artifact"] == lesson["artifact"] for r in matching), "critical step lacks bound G3 report")
        if final and step.get("critical"):
            require(step["mappings"], "unmapped critical Step")
    if final:
        require(step_ids and lessons, "final traceability is empty")
        manifest = workspace(root)
        selection = read(inside(root, "logic/selection.yaml"))
        selected = set(selection["selected_union"])
        require(selected == set(selection["selected_by_user"]) | set(selection["selected_by_director"]) and selected, "invalid chain selection")
        required = {(c, m) for c in selected for m in manifest["render_modes"]}
        require(required == {(l["chain_id"], l["render_mode"]) for l in lessons.values()}, "required chain/mode missing or extra")
        frozen = {c["chain_id"]: c for c in manifest["frozen_logic_chains"]}
        require(len(frozen) == len(manifest["frozen_logic_chains"]) and selected <= set(frozen), "frozen chain coverage missing")
        for chain in selected:
            record = frozen[chain]
            check_ref(root, record["artifact"])
            critical = record["critical_step_ids"]
            require(isinstance(critical, list) and critical and set(critical) <= step_ids, "critical step omitted")
            require(any(r["gate"] == "G1" and r["artifact"] == record["artifact"] for r in reports.values()), "chain lacks hash-bound G1")
            for step_id in critical:
                step = next(s for s in data["steps"] if s["step_id"] == step_id)
                require(step.get("critical") is True, "critical step downgraded")
                mapped = [lessons[m["lesson_id"]] for m in step["mappings"]]
                require(all(l["chain_id"] == chain for l in mapped), "step mapped to another chain")
                require(set(manifest["render_modes"]) == {l["render_mode"] for l in mapped}, "critical step missing in a render mode")
        for lesson in lessons.values():
            frozen_chain = frozen[lesson["chain_id"]]
            require(lesson.get("chain_version") == frozen_chain["version"] and lesson["chain_ref"] == frozen_chain["artifact"], "Lesson references stale frozen chain")
            gates = {r["gate"] for r in reports.values() if r["artifact"] == lesson["artifact"] and r["verdict"] != "FAIL"}
            require({"G2", "G3", "G4"} <= gates, "Lesson scene gates incomplete")
        if set(manifest["render_modes"]) == {"2d", "3d"}:
            for chain in selected:
                modes = [l["semantic_frame_ids"] for l in lessons.values() if l["chain_id"] == chain]
                require(all(m == modes[0] for m in modes), "cross-mode semantic mismatch")
            for chain in selected:
                pair = [l["artifact"] for l in lessons.values() if l["chain_id"] == chain]
                require(any(r["gate"] == "G5" and chain in r["checked_ids"] and all(a in r["evidence_refs"] for a in pair) for r in reports.values()), "missing hash-bound per-chain G5")
        html_hash = digest(inside(root, "dist/index.html"))
        final_reports = [r for r in reports.values() if r["gate"] == "G6" and r["verdict"] != "FAIL" and r["artifact"] == {"path": "dist/index.html", "sha256": html_hash}]
        require({"html_animation_logic_validator", "html_animation_visual_validator"} <= {r["validator_role"] for r in final_reports}, "missing independent final G6 reports")
    return {"steps": len(step_ids), "lessons": len(lessons), "reports": len(reports)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("compose", "query", "receipt", "intake", "result", "validate"))
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--project", type=Path)
    parser.add_argument("--request", type=Path)
    parser.add_argument("--accept", action="store_true", help="intake only: persist in receiver's inbound-calls directory")
    args = parser.parse_args()
    root = args.workspace.resolve()
    project = args.project.resolve() if args.project else root.parent.parent
    try:
        if args.action == "validate":
            output = validate_exchange(root, project)
        else:
            require(args.request is not None, "--request required")
            value = read(args.request)
            if args.action == "compose":
                output = compose(root, value)
            elif args.action == "query":
                output = query(root, project, value)
            elif args.action == "receipt":
                output = receipt(root, value)
            elif args.action == "result":
                output = external_result(root, project, value)
            else:
                output = intake(root, project, value)
                if args.accept:
                    target = inside(root, "state/inbound-calls/" + value["call_id"] + ".json", exists=False)
                    if target.exists():
                        require(read(target) == value, "call ID already used for different input")
                    else:
                        emit(target, value)
                    output["intake_ref"] = {"path": target.relative_to(root).as_posix(), "sha256": digest(target)}
                    # Director registers this reference in its own exchange state.
        print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
        return 0
    except (ExchangeError, OSError, ValueError, KeyError, TypeError, IndexError, yaml.YAMLError, subprocess.TimeoutExpired) as exc:
        print(json.dumps({"status": "blocked", "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
