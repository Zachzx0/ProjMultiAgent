#!/usr/bin/env python3
"""Validate the resumable structure and phase gates of a novel workspace."""

from __future__ import annotations

from novel_exchange import workspace as check_workspace, validate_exchange, packet_components, check_layer

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

import yaml


REQUIRED_FILES = (
    "project.yaml",
    "requirements.md",
    "outline/outline.md",
    "canon/world.md",
    "canon/timeline.md",
    "canon/continuity-ledger.md",
    "research/sources.yaml",
    "state/run-state.yaml",
    "state/events.jsonl",
    "packets/_templates/core.yaml",
    "packets/_templates/beats.yaml",
    "work/_templates/writer-output.md",
    "work/_templates/integration-manifest.md",
    "continuity/_template.md",
    "reviews/_template.md",
    "chapters/_template.md",
)
REQUIRED_DIRS = ("canon/characters", "guides", "research/notes", "packets", "work", "continuity", "reviews", "chapters", "state/checkpoints")
GUIDE_ROLES = ("outline", "character", "dialogue", "environment", "review", "director")
HARD_GATES = ("legal", "platform_safety", "copyright", "hard_user_constraints")
PHASES = (
    "intake", "clarifying", "outline_drafting", "outline_review", "outline_revision", "outline_agent_approved",
    "outline_approved", "packet_ready", "chapter_drafting", "chapter_integration", "continuity_review", "chapter_review",
    "chapter_revision", "chapter_approved", "final_review", "complete", "paused", "blocked",
)
OUTLINE_REVIEWED_PHASES = {
    "outline_agent_approved", "outline_approved", "packet_ready", "chapter_drafting", "chapter_integration", "continuity_review",
    "chapter_review", "chapter_revision", "chapter_approved", "final_review", "complete",
}
USER_APPROVED_PHASES = OUTLINE_REVIEWED_PHASES - {"outline_agent_approved"}
PACKET_REQUIRED_PHASES = {
    "packet_ready", "chapter_drafting", "chapter_integration", "continuity_review", "chapter_review",
    "chapter_revision", "chapter_approved",
}
WRITER_OUTPUT_REQUIRED_PHASES = {"chapter_integration", "continuity_review", "chapter_review", "chapter_revision", "chapter_approved"}
INTEGRATION_REQUIRED_PHASES = {"continuity_review", "chapter_review", "chapter_revision", "chapter_approved"}
CONTINUITY_REQUIRED_PHASES = {"chapter_review", "chapter_revision", "chapter_approved"}
REVIEW_REPORT_REQUIRED_PHASES = {"chapter_revision", "chapter_approved"}
PLACEHOLDER = re.compile(r"\{\{[^{}\n]+\}\}")
HASH = re.compile(r"sha256:[0-9a-fA-F]{64}\Z")
PASS_DECISION = re.compile(r"(?im)^\s*decision\s*:\s*['\"]?pass\b")
CHAPTER_ID = re.compile(r"(?:V\d{2,}-S\d{2,}-)?C\d{3,}\Z")
FORBIDDEN_MEMORY_KEYS = {
    "lexicon_allow",
    "speech_signature",
    "voice_signature",
    "signature_phrases",
    "evidence_paragraph",
    "evidence_paragraphs",
    "source_paragraph",
    "source_paragraphs",
    "imitation_prompt",
}


def load_yaml(path: Path) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---"):
        return {}
    match = re.match(r"\A---\s*\n(.*?)\n---(?:\s*\n|\Z)", text, re.DOTALL)
    if not match:
        return {}
    data = yaml.safe_load(match.group(1))
    return data if isinstance(data, dict) else {}


def byte_hash(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def forbidden_key_paths(value: object, prefix: str = "") -> list[str]:
    found: list[str] = []
    if isinstance(value, dict):
        for key, child in value.items():
            key_text = str(key)
            path = f"{prefix}.{key_text}" if prefix else key_text
            if key_text.lower() in FORBIDDEN_MEMORY_KEYS:
                found.append(path)
            found.extend(forbidden_key_paths(child, path))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            found.extend(forbidden_key_paths(child, f"{prefix}[{index}]"))
    return found


def gate_status(value: object) -> str | None:
    if isinstance(value, dict):
        status = value.get("status")
        return str(status).lower() if status is not None else None
    return str(value).lower() if value is not None else None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--expect-phase", choices=PHASES, help="Require the exact milestone expected by the current request")
    return parser.parse_args()


def scalar(text: str, key: str) -> str | None:
    match = re.search(rf"(?m)^\s*{re.escape(key)}\s*:\s*['\"]?([^\n'\"#]+)", text)
    return match.group(1).strip() if match else None


def non_template_files(directory: Path, pattern: str) -> list[Path]:
    return sorted(p for p in directory.glob(pattern) if not p.name.startswith("_"))


def review_files(root: Path, target_hint: str) -> list[Path]:
    hint = target_hint.lower()
    return sorted(
        p for p in (root / "reviews").iterdir()
        if p.is_file() and not p.name.startswith("_") and hint in p.name.lower() and p.suffix.lower() in {".md", ".json", ".yaml", ".yml"}
    )


def report_passes(path: Path) -> bool:
    if path.suffix.lower() == ".json":
        try:
            return str(json.loads(path.read_text(encoding="utf-8")).get("decision", "")).lower() == "pass"
        except (json.JSONDecodeError, AttributeError):
            return False
    return str(frontmatter(path).get("decision", "")).lower() == "pass"


def report_hard_gates_pass(path: Path) -> bool:
    if path.suffix.lower() == ".json":
        try:
            gates = json.loads(path.read_text(encoding="utf-8")).get("hard_gates", {})
        except (json.JSONDecodeError, AttributeError):
            return False
    else:
        gates = frontmatter(path).get("hard_gates", {})
    return isinstance(gates, dict) and all(gate_status(gates.get(key)) == "pass" for key in HARD_GATES)


def report_mode(path: Path) -> str | None:
    if path.suffix.lower() == ".json":
        try:
            value = json.loads(path.read_text(encoding="utf-8")).get("mode")
            return str(value) if value is not None else None
        except (json.JSONDecodeError, AttributeError):
            return None
    value = frontmatter(path).get("mode")
    return str(value) if value is not None else None


def report_decision(path: Path) -> str | None:
    if path.suffix.lower() == ".json":
        try:
            value = json.loads(path.read_text(encoding="utf-8")).get("decision")
            return str(value).lower() if value is not None else None
        except (json.JSONDecodeError, AttributeError):
            return None
    value = frontmatter(path).get("decision")
    return str(value).lower() if value is not None else None


def report_target_hash(path: Path) -> str | None:
    if path.suffix.lower() == ".json":
        try:
            value = json.loads(path.read_text(encoding="utf-8")).get("target_hash")
        except (json.JSONDecodeError, AttributeError):
            return None
    else:
        value = frontmatter(path).get("target_hash")
    return str(value).lower() if value is not None else None


def continuity_report_passes(path: Path) -> bool:
    if path.suffix.lower() == ".json":
        try:
            return str(json.loads(path.read_text(encoding="utf-8")).get("status", "")).lower() == "pass"
        except (json.JSONDecodeError, AttributeError):
            return False
    return str(frontmatter(path).get("status", "")).lower() == "pass"


def concrete(value: str | None) -> bool:
    return bool(value and value.lower() not in {"null", "none", "~"} and not PLACEHOLDER.search(value))


def state_artifact(
    root: Path, state_text: str, path_key: str, hash_key: str, errors: list[str]
) -> Path | None:
    path_value = scalar(state_text, path_key)
    hash_value = scalar(state_text, hash_key)
    target: Path | None = None
    if not concrete(path_value):
        errors.append(f"State must record a concrete {path_key}")
    else:
        relative = Path(path_value)
        if relative.is_absolute():
            errors.append(f"State {path_key} must be workspace-relative")
        else:
            target = (root / relative).resolve()
            try:
                target.relative_to(root)
            except ValueError:
                errors.append(f"State {path_key} escapes the novel workspace")
                target = None
            if target is not None and not target.is_file():
                errors.append(f"State artifact is missing for {path_key}: {path_value}")
                target = None
    valid_hash = concrete(hash_value) and bool(HASH.fullmatch(hash_value or ""))
    if not valid_hash:
        errors.append(f"State {hash_key} must be a concrete sha256 digest")
    elif target is not None:
        actual_hash = "sha256:" + hashlib.sha256(target.read_bytes()).hexdigest()
        if hash_value.lower() != actual_hash:
            errors.append(f"State {hash_key} does not match the artifact contents")
    return target


def mapped_artifact(
    root: Path, entry: object, label: str, errors: list[str]
) -> Path | None:
    if not isinstance(entry, dict):
        errors.append(f"{label} must be a path/hash mapping")
        return None
    path_value = entry.get("path")
    hash_value = entry.get("hash")
    if not concrete(str(path_value) if path_value is not None else None):
        errors.append(f"{label}.path must be concrete")
        return None
    relative = Path(str(path_value))
    if relative.is_absolute():
        errors.append(f"{label}.path must be workspace-relative")
        return None
    target = (root / relative).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        errors.append(f"{label}.path escapes the novel workspace")
        return None
    if not target.is_file():
        errors.append(f"{label}.path is missing: {path_value}")
        return None
    if not isinstance(hash_value, str) or not HASH.fullmatch(hash_value):
        errors.append(f"{label}.hash must be a concrete sha256 digest")
    elif byte_hash(target).lower() != hash_value.lower():
        errors.append(f"{label}.hash does not match the artifact contents")
    return target


def main() -> int:
    args = parse_args()
    root = args.workspace.expanduser().resolve()
    errors: list[str] = []
    warnings: list[str] = []
    phase: str | None = None
    state_tasks: dict = {}
    state_events: list[dict] = []
    stale_paths: set[str] = set()

    if root.is_dir():
        try:
            check_workspace(root)
            validate_exchange(root)
        except (ValueError, OSError, KeyError, TypeError) as exc:
            print(f"FAIL: {exc}")
            return 1

    if not root.is_dir():
        errors.append(f"Workspace does not exist: {root}")
    else:
        for relative in REQUIRED_FILES:
            if not (root / relative).is_file():
                errors.append(f"Missing file: {relative}")
        for relative in REQUIRED_DIRS:
            if not (root / relative).is_dir():
                errors.append(f"Missing directory: {relative}")
        for role in GUIDE_ROLES:
            if not (root / "guides" / role / "guide.md").is_file():
                errors.append(f"Missing guide: guides/{role}/guide.md")

    if not errors:
        project_text = (root / "project.yaml").read_text(encoding="utf-8")
        requirements = (root / "requirements.md").read_text(encoding="utf-8")
        outline = (root / "outline/outline.md").read_text(encoding="utf-8")
        state_text = (root / "state/run-state.yaml").read_text(encoding="utf-8")
        project_data = load_yaml(root / "project.yaml")
        state_data = load_yaml(root / "state/run-state.yaml")
        try:
            schema_version = int(project_data.get("schema_version", 1))
        except (TypeError, ValueError):
            schema_version = -1
            errors.append("project.yaml schema_version must be an integer")
        if schema_version != 3:
            errors.append(f"Unsupported project schema_version: {schema_version}")
        if schema_version == 3:
            for relative in (
                "outline/story-ledger.md",
                "research/proposals/_template.yaml",
                "final/_manifest-template.yaml",
            ):
                if not (root / relative).is_file():
                    errors.append(f"Missing v3 file: {relative}")
            if state_data.get("schema_version") != 3:
                errors.append("v3 project requires state schema_version: 3")
            if state_data.get("validation_mode") not in {"script", "manual"}:
                errors.append("v3 state validation_mode must be script or manual")

        review_text = scalar(project_text, "review_level")
        try:
            review_level = int(review_text or "")
            if not 0 <= review_level <= 10:
                raise ValueError
        except ValueError:
            review_level = -1
            errors.append("project.yaml review_level must be an integer in 0..10")

        planned_chapters = -1
        for key in ("planned_volumes", "planned_chapters"):
            value = scalar(project_text, key)
            try:
                parsed_count = int(value or "")
                if parsed_count < 1:
                    raise ValueError
                if key == "planned_chapters":
                    planned_chapters = parsed_count
            except ValueError:
                errors.append(f"project.yaml {key} must be a positive integer")

        workflow_mode = scalar(project_text, "mode")
        if workflow_mode not in {"interactive", "autopilot"}:
            errors.append("project.yaml workflow mode must be interactive or autopilot")

        phase = scalar(state_text, "phase")
        if phase not in PHASES:
            errors.append(f"Unknown state phase: {phase!r}")
        if schema_version == 1 and phase in {
            "packet_ready",
            "chapter_drafting",
            "chapter_integration",
            "continuity_review",
            "chapter_review",
            "chapter_revision",
            "chapter_approved",
            "final_review",
            "complete",
        }:
            errors.append("schema v1 production/final phases require migration to v3 before validation can pass")
        if args.expect_phase and phase != args.expect_phase:
            errors.append(f"Expected phase {args.expect_phase!r}, found {phase!r}")
        for key in ("next_action", "next_gate"):
            if f"{key}:" not in state_text:
                errors.append(f"State is missing {key}")

        if schema_version == 3:
            tasks = state_data.get("tasks", {})
            if not isinstance(tasks, dict):
                errors.append("v3 state tasks must be a mapping")
            else:
                state_tasks = tasks
                valid_task_statuses = {"queued", "running", "produced", "validated", "committed", "failed", "stale"}
                for task_key, task in tasks.items():
                    if not isinstance(task, dict):
                        errors.append(f"Task {task_key} must be a mapping")
                        continue
                    if task.get("status") not in valid_task_statuses:
                        errors.append(f"Task {task_key} has invalid status")
                    allowed = task.get("allowed_writes", [])
                    if not isinstance(allowed, list):
                        errors.append(f"Task {task_key} allowed_writes must be a list")
            for line_no, line in enumerate((root / "state/events.jsonl").read_text(encoding="utf-8").splitlines(), 1):
                if not line.strip():
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    errors.append(f"events.jsonl line {line_no} is not valid JSON")
                    continue
                if not isinstance(event, dict) or not event.get("event_id") or not event.get("type"):
                    errors.append(f"events.jsonl line {line_no} lacks event_id/type")
                else:
                    state_events.append(event)

            stale_value = state_data.get("stale_artifacts", [])
            if not isinstance(stale_value, list) or any(not isinstance(item, str) for item in stale_value):
                errors.append("v3 stale_artifacts must be a list of workspace-relative paths")
            else:
                stale_paths = {Path(item).as_posix() for item in stale_value}

            memory_refs = state_data.get("agent_memory_refs", [])
            if not isinstance(memory_refs, list):
                errors.append("v3 agent_memory_refs must be a list")
            else:
                for index, ref in enumerate(memory_refs):
                    label = f"agent_memory_refs[{index}]"
                    if not isinstance(ref, dict):
                        errors.append(f"{label} must be a reviewed memory reference mapping")
                        continue
                    if ref.get("approved") is not True:
                        errors.append(f"{label} must record approved: true before activation")
                    manifest = mapped_artifact(
                        root,
                        {"path": ref.get("manifest_path"), "hash": ref.get("manifest_hash")},
                        f"{label}.manifest",
                        errors,
                    )
                    review = mapped_artifact(
                        root,
                        {"path": ref.get("review_path"), "hash": ref.get("review_hash")},
                        f"{label}.review",
                        errors,
                    )
                    if manifest is not None:
                        try:
                            manifest.relative_to(root / "learning")
                        except ValueError:
                            errors.append(f"{label} manifest must be stored under learning/")
                        manifest_data = load_yaml(manifest)
                        if manifest_data.get("approved") is not True:
                            errors.append(f"{label} manifest must record approved: true")
                        forbidden = forbidden_key_paths(manifest_data)
                        if forbidden:
                            errors.append(f"{label} contains forbidden source-style memory fields: " + ", ".join(forbidden))
                        artifact_entries = manifest_data.get("artifacts", [])
                        if not isinstance(artifact_entries, list):
                            errors.append(f"{label} manifest artifacts must be a list")
                        else:
                            for artifact_index, entry in enumerate(artifact_entries):
                                memory_artifact = mapped_artifact(
                                    root,
                                    entry,
                                    f"{label}.artifacts[{artifact_index}]",
                                    errors,
                                )
                                if memory_artifact is None:
                                    continue
                                try:
                                    memory_artifact.relative_to(manifest.parent)
                                except ValueError:
                                    errors.append(f"{label}.artifacts[{artifact_index}] escapes its memory-pack directory")
                                    continue
                                if memory_artifact.suffix.lower() not in {".yaml", ".yml", ".json"}:
                                    errors.append(f"{label}.artifacts[{artifact_index}] must be structured YAML or JSON")
                                    continue
                                artifact_data = load_yaml(memory_artifact)
                                artifact_forbidden = forbidden_key_paths(artifact_data)
                                if artifact_forbidden:
                                    errors.append(
                                        f"{label}.artifacts[{artifact_index}] contains forbidden source-style memory fields: "
                                        + ", ".join(artifact_forbidden)
                                    )
                    if review is not None:
                        try:
                            review.relative_to(root / "reviews")
                        except ValueError:
                            errors.append(f"{label} review must be stored under reviews/")
                        if not report_passes(review) or not report_hard_gates_pass(review):
                            errors.append(f"{label} requires a passing independent review with all hard gates")
                        if manifest is not None and report_target_hash(review) != byte_hash(manifest).lower():
                            errors.append(f"{label} review target_hash does not match memory manifest bytes")
                    confirmation = ref.get("user_confirmation_event")
                    matching_events = [
                        event for event in state_events
                        if event.get("event_id") == confirmation
                        and event.get("type") in {"memory.approved", "learning.memory_approved"}
                        and event.get("actor") == "user"
                    ]
                    if not confirmation or not matching_events:
                        errors.append(f"{label} requires a recorded user confirmation event")
                    elif manifest is not None and not any(
                        str(event.get("hash", "")).lower() == byte_hash(manifest).lower()
                        for event in matching_events
                    ):
                        errors.append(f"{label} confirmation event is not bound to the memory manifest hash")

        mermaid_blocks = re.findall(r"(?is)```mermaid\s+.*?```", outline)
        if len(mermaid_blocks) < 4:
            errors.append("Outline must contain at least four Mermaid views")
        for marker, pattern in (
            ("sequenceDiagram", r"\bsequenceDiagram\b"),
            ("flowchart", r"\b(?:flowchart|graph)\s+(?:LR|RL|TD|BT)\b"),
            ("mindmap", r"\bmindmap\b"),
        ):
            if not re.search(pattern, outline):
                errors.append(f"Outline is missing Mermaid view: {marker}")
        graph_views = re.findall(
            r"(?is)```mermaid\s*(?:graph|flowchart)\s+(?:LR|RL|TD|BT)\b",
            outline,
        )
        if len(graph_views) < 2:
            errors.append("Outline needs distinct causal and character-relationship graph views")

        if phase in OUTLINE_REVIEWED_PHASES:
            for label, text in (
                ("project.yaml", project_text),
                ("requirements.md", requirements),
                ("outline/outline.md", outline),
                ("state/run-state.yaml", state_text),
            ):
                if PLACEHOLDER.search(text):
                    errors.append(f"{label} still contains unresolved template placeholders")
            if scalar(requirements, "status") not in {"confirmed", "approved"}:
                errors.append("requirements.md must be confirmed before the outline review gate can pass")
            if scalar(outline, "status") not in {"agent_approved", "approved"}:
                errors.append("Outline status must be agent_approved or approved after editorial review")
            if scalar(state_text, "agent_review_status") != "pass":
                errors.append("State must record agent_review_status: pass")
            outline_reports = review_files(root, "outline")
            if not outline_reports:
                errors.append("No outline review report was found")
            elif not any(report_passes(path) for path in outline_reports):
                errors.append("No outline review report records decision: pass")
            elif not any(report_passes(path) and report_hard_gates_pass(path) for path in outline_reports):
                errors.append("A passing outline review must explicitly record all four hard gates as pass")
            elif schema_version == 3 and not any(
                report_passes(path)
                and report_hard_gates_pass(path)
                and report_target_hash(path) == byte_hash(root / "outline/outline.md").lower()
                for path in outline_reports
            ):
                errors.append("No passing outline review is bound to the current outline hash")
            if review_level == 0 and outline_reports and not any(
                report_passes(path) and report_hard_gates_pass(path) and report_mode(path) == "pass_through"
                for path in outline_reports
            ):
                errors.append("Level 0 outline review must record mode: pass_through")
        else:
            pending = sum(len(PLACEHOLDER.findall(text)) for text in (requirements, outline))
            if pending:
                warnings.append(f"Workspace is pre-approval and still has {pending} template placeholders")

        if phase == "outline_agent_approved":
            if scalar(outline, "status") != "agent_approved":
                errors.append("outline_agent_approved requires outline status: agent_approved")
            if workflow_mode != "interactive":
                errors.append("outline_agent_approved is only valid in interactive mode")
            if scalar(state_text, "user_approval_status") != "pending":
                errors.append("Interactive outline gate must remain pending until the user approves it")
        elif phase in USER_APPROVED_PHASES:
            if scalar(outline, "status") != "approved":
                errors.append("Outline must be approved before chapter production")
            expected_approval = "approved" if workflow_mode == "interactive" else "not_required"
            if scalar(state_text, "user_approval_status") != expected_approval:
                errors.append(f"{workflow_mode} mode requires user_approval_status: {expected_approval}")

        current_chapter_id = scalar(state_text, "id")
        packet: Path | None = None
        packet_actual_hash: str | None = None
        selected_roles: list[str] = []
        packet_lane_modes: dict[str, str] = {}
        packet_prose_owners: dict[str, str] = {}
        packet_contract_hash: str | None = None
        selected_outputs: dict[str, Path] = {}
        integrated_draft: Path | None = None
        integration_manifest: Path | None = None
        continuity_report: Path | None = None
        current_review: Path | None = None
        if phase in PACKET_REQUIRED_PHASES:
            if not concrete(current_chapter_id):
                errors.append("Chapter production phase requires current_chapter.id")
            if not concrete(scalar(state_text, "packet_id")):
                errors.append("Chapter production phase requires current_chapter.packet_id")
            packet = state_artifact(root, state_text, "packet_path", "packet_hash", errors)
            if packet is not None and concrete(current_chapter_id) and current_chapter_id not in packet.as_posix():
                errors.append("packet_path does not belong to current_chapter.id")
            if packet is not None and packet.relative_to(root).as_posix() in stale_paths:
                errors.append("current packet is listed as stale")
            if packet is not None:
                packet_actual_hash = byte_hash(packet)
                try:
                    packet_meta, packet_component_hashes = packet_components(root, packet.relative_to(root).as_posix())
                except (ValueError, KeyError, TypeError, OSError, yaml.YAMLError) as exc:
                    print(json.dumps({"ok": False, "errors": [str(exc)]}, ensure_ascii=False))
                    return 1
                roles_value = packet_meta.get("assigned_roles", [])
                if not isinstance(roles_value, list) or any(not isinstance(role, str) for role in roles_value):
                    errors.append("Packet assigned_roles must be a list of role names")
                else:
                    selected_roles = list(dict.fromkeys(roles_value))
                    if len(selected_roles) != len(roles_value):
                        errors.append("Packet assigned_roles contains duplicates")
                prose_owners = packet_meta.get("prose_owners", {})
                lane_modes = packet_meta.get("lane_modes", {})
                if schema_version == 3:
                    if not isinstance(lane_modes, dict):
                        errors.append("v3 packet lane_modes must be a mapping")
                    else:
                        packet_lane_modes = {str(key): str(value) for key, value in lane_modes.items()}
                        if set(packet_lane_modes) != set(selected_roles):
                            errors.append("Packet lane_modes keys must exactly match assigned_roles")
                        invalid_modes = sorted(
                            role for role, mode in packet_lane_modes.items()
                            if mode not in {"constraints", "fragments", "prose"}
                        )
                        if invalid_modes:
                            errors.append("Packet has invalid lane_mode for: " + ", ".join(invalid_modes))
                    if not isinstance(prose_owners, dict) or not prose_owners:
                        errors.append("v3 packet prose_owners must be a non-empty beat-to-owner mapping")
                    else:
                        packet_prose_owners = {str(key): str(value) for key, value in prose_owners.items()}
                        if any(not key.strip() or not value.strip() for key, value in packet_prose_owners.items()):
                            errors.append("Packet prose_owners cannot contain empty beat or owner names")
                        for beat, owner in packet_prose_owners.items():
                            if owner == "chapter_integrator":
                                continue
                            if owner not in selected_roles:
                                errors.append(f"Packet prose owner {owner!r} for {beat} is not a selected role")
                            elif packet_lane_modes.get(owner) != "prose":
                                errors.append(f"Packet prose owner {owner!r} for {beat} does not have lane_mode: prose")
                    contract_value = packet_meta.get("contract_hash")
                    if not isinstance(contract_value, str) or not HASH.fullmatch(contract_value):
                        errors.append("v3 packet contract_hash must be a concrete sha256 digest")
                    else:
                        packet_contract_hash = contract_value.lower()

        if phase in WRITER_OUTPUT_REQUIRED_PHASES:
            if schema_version == 3:
                current = state_data.get("current_chapter", {})
                outputs = current.get("specialist_outputs", {}) if isinstance(current, dict) else {}
                if not isinstance(outputs, dict):
                    errors.append("current_chapter.specialist_outputs must be a mapping")
                    outputs = {}
                extra_roles = sorted(set(outputs) - set(selected_roles))
                if extra_roles:
                    errors.append("specialist_outputs contains roles not selected by packet: " + ", ".join(extra_roles))
                for role in selected_roles:
                    artifact = mapped_artifact(root, outputs.get(role), f"specialist_outputs.{role}", errors)
                    if artifact is None:
                        continue
                    selected_outputs[role] = artifact
                    meta = frontmatter(artifact)
                    try:
                        check_layer(root, packet.relative_to(root).as_posix(), role, meta)
                    except (ValueError, KeyError, TypeError) as exc:
                        errors.append(f"{role}: {exc}")
                    if str(meta.get("role", "")) != role:
                        errors.append(f"{role} output role does not match its specialist_outputs key")
                    if str(meta.get("lane_mode", "")) != packet_lane_modes.get(role):
                        errors.append(f"{role} output lane_mode does not match the frozen packet")
                    if str(meta.get("status", "")).lower() not in {"validated", "committed"}:
                        errors.append(f"{role} output status must be validated or committed before integration")
                    if packet_contract_hash and str(meta.get("contract_hash", "")).lower() != packet_contract_hash:
                        errors.append(f"{role} output contract_hash does not match the frozen packet")
                    if not isinstance(meta.get("input_artifacts"), dict):
                        errors.append(f"{role} output input_artifacts must be a mapping")
                    else:
                        for source_path, source_hash in meta["input_artifacts"].items():
                            reference = source_hash if isinstance(source_hash, dict) else {"path": source_path, "hash": source_hash}
                            mapped_artifact(root, reference, f"{role}.input_artifacts.{source_path}", errors)
                    covered = meta.get("covered_beats", [])
                    if (
                        not isinstance(covered, list)
                        or not covered
                        or any(not isinstance(beat, str) for beat in covered)
                    ):
                        errors.append(f"{role} output covered_beats must be a non-empty list")
                    elif any(beat not in packet_prose_owners for beat in covered):
                        errors.append(f"{role} output covers a beat absent from packet prose_owners")
                    relative_output = artifact.relative_to(root).as_posix()
                    task_matches = [
                        (task_key, task) for task_key, task in state_tasks.items()
                        if isinstance(task, dict) and Path(str(task.get("output_path", ""))).as_posix() == relative_output
                    ]
                    if len(task_matches) != 1:
                        errors.append(f"{role} output must have exactly one matching task registry entry")
                    else:
                        task_key, task = task_matches[0]
                        if task.get("role") not in {role, f"{role}_writer"}:
                            errors.append(f"Task {task_key} role does not match {role} output")
                        try:
                            check_layer(root, packet.relative_to(root).as_posix(), role, task)
                        except (ValueError, KeyError, TypeError) as exc:
                            errors.append(f"Task {task_key}: {exc}")
                        if packet_contract_hash and str(task.get("contract_hash", "")).lower() != packet_contract_hash:
                            errors.append(f"Task {task_key} contract_hash is stale")
                        if str(task.get("output_hash", "")).lower() != byte_hash(artifact).lower():
                            errors.append(f"Task {task_key} output_hash does not match bytes")
                        if task.get("status") not in {"validated", "committed"}:
                            errors.append(f"Task {task_key} is not validated or committed")
                        if task.get("input_artifacts") != meta.get("input_artifacts"):
                            errors.append(f"Task {task_key} input_artifacts differs from its layer")
                        allowed = task.get("allowed_writes", [])
                        if not isinstance(allowed, list) or relative_output not in [Path(str(item)).as_posix() for item in allowed]:
                            errors.append(f"Task {task_key} allowed_writes does not contain its output")
                    if relative_output in stale_paths:
                        errors.append(f"{role} output is listed as stale")
                    if concrete(current_chapter_id) and current_chapter_id not in artifact.as_posix():
                        errors.append(f"specialist_outputs.{role} does not belong to current_chapter.id")
                current_packet_tasks = [
                    task_key for task_key, task in state_tasks.items()
                    if isinstance(task, dict)
                    and str(task.get("packet_hash", "")).lower() == (packet_actual_hash or "").lower()
                    and task.get("status") == "stale"
                ]
                if current_packet_tasks:
                    errors.append("Current packet has stale tasks: " + ", ".join(current_packet_tasks))
            else:
                for role in ("character", "dialogue", "environment"):
                    artifact = state_artifact(root, state_text, f"{role}_output_path", f"{role}_output_hash", errors)
                    if artifact is not None and concrete(current_chapter_id) and current_chapter_id not in artifact.as_posix():
                        errors.append(f"{role}_output_path does not belong to current_chapter.id")

        if phase in INTEGRATION_REQUIRED_PHASES:
            for path_key, hash_key in (
                ("integrated_draft_path", "integrated_draft_hash"),
                ("integration_manifest_path", "integration_manifest_hash"),
            ):
                artifact = state_artifact(root, state_text, path_key, hash_key, errors)
                if path_key == "integrated_draft_path":
                    integrated_draft = artifact
                else:
                    integration_manifest = artifact
                if artifact is not None and concrete(current_chapter_id) and current_chapter_id not in artifact.as_posix():
                    errors.append(f"{path_key} does not belong to current_chapter.id")
            if schema_version == 3 and integration_manifest is not None:
                manifest_meta = frontmatter(integration_manifest)
                if packet_actual_hash and str(manifest_meta.get("packet_hash", "")).lower() != packet_actual_hash.lower():
                    errors.append("integration manifest packet_hash does not match packet bytes")
                if packet_contract_hash and str(manifest_meta.get("contract_hash", "")).lower() != packet_contract_hash:
                    errors.append("integration manifest contract_hash does not match packet contract")
                if integrated_draft is not None and str(manifest_meta.get("integrated_hash", "")).lower() != byte_hash(integrated_draft).lower():
                    errors.append("integration manifest integrated_hash does not match draft bytes")
                source_artifacts = manifest_meta.get("source_artifacts", {})
                if not isinstance(source_artifacts, dict) or set(source_artifacts) != set(selected_roles):
                    errors.append("integration manifest source_artifacts must exactly match packet assigned_roles")
                else:
                    for role in selected_roles:
                        source = mapped_artifact(
                            root, source_artifacts.get(role), f"integration source_artifacts.{role}", errors
                        )
                        expected = selected_outputs.get(role)
                        if source is not None and expected is not None and source != expected:
                            errors.append(f"integration source_artifacts.{role} does not reference the selected output")
                if manifest_meta.get("prose_owners") != packet_prose_owners:
                    errors.append("integration manifest prose_owners does not match the frozen packet")

            current_dependencies = [
                path for path in (
                    packet,
                    *selected_outputs.values(),
                    integrated_draft,
                    integration_manifest,
                )
                if path is not None
            ]
            for dependency in current_dependencies:
                relative = dependency.relative_to(root).as_posix()
                if relative in stale_paths:
                    errors.append(f"Current dependency is listed as stale: {relative}")

        if phase in CONTINUITY_REQUIRED_PHASES:
            continuity_report = state_artifact(
                root, state_text, "continuity_report_path", "continuity_report_hash", errors
            )
            if scalar(state_text, "continuity_status") != "pass":
                errors.append("chapter_review requires continuity_status: pass")
            if continuity_report is not None and not continuity_report_passes(continuity_report):
                errors.append("The recorded continuity report does not contain status: pass")
            if schema_version == 3 and continuity_report is not None and integrated_draft is not None:
                continuity_meta = frontmatter(continuity_report)
                target_hash = str(continuity_meta.get("target_hash", "")).lower()
                if target_hash != byte_hash(integrated_draft).lower():
                    errors.append("continuity report target_hash does not match integrated draft bytes")
                if packet_actual_hash and str(continuity_meta.get("packet_hash", "")).lower() != packet_actual_hash.lower():
                    errors.append("continuity report packet_hash does not match packet bytes")
            if continuity_report is not None and concrete(current_chapter_id) and current_chapter_id not in continuity_report.as_posix():
                errors.append("continuity_report_path does not belong to current_chapter.id")
            if continuity_report is not None and continuity_report.relative_to(root).as_posix() in stale_paths:
                errors.append("continuity report is listed as stale")

        if phase in REVIEW_REPORT_REQUIRED_PHASES:
            current_review = state_artifact(root, state_text, "review_report_path", "review_report_hash", errors)
            if current_review is not None:
                decision = report_decision(current_review)
                if phase == "chapter_revision" and decision not in {"revise", "reject"}:
                    errors.append("chapter_revision requires a review decision of revise or reject")
                if phase == "chapter_approved":
                    if decision != "pass":
                        errors.append("chapter_approved requires a review decision of pass")
                    if not report_hard_gates_pass(current_review):
                        errors.append("chapter_approved requires all four hard gates to pass")
                    if review_level == 0 and report_mode(current_review) != "pass_through":
                        errors.append("Level 0 chapter approval requires mode: pass_through")
                if concrete(current_chapter_id) and current_chapter_id not in current_review.as_posix():
                    errors.append("review_report_path does not belong to current_chapter.id")
                if schema_version == 3 and integrated_draft is not None and report_target_hash(current_review) != byte_hash(integrated_draft).lower():
                    errors.append("review report target_hash does not match integrated draft bytes")
                if current_review.relative_to(root).as_posix() in stale_paths:
                    errors.append("review report is listed as stale")

        if phase == "chapter_approved":
            approved_artifact = state_artifact(
                root, state_text, "approved_chapter_path", "approved_chapter_hash", errors
            )
            if approved_artifact is not None and concrete(current_chapter_id) and current_chapter_id not in approved_artifact.as_posix():
                errors.append("approved_chapter_path does not belong to current_chapter.id")
            if schema_version == 3 and approved_artifact is not None and current_review is not None:
                if report_target_hash(current_review) != byte_hash(approved_artifact).lower():
                    errors.append("passing review target_hash does not match approved chapter bytes")
            if approved_artifact is not None and approved_artifact.relative_to(root).as_posix() in stale_paths:
                errors.append("approved chapter is listed as stale")

        approved_chapters = non_template_files(root / "chapters", "*.md")
        for chapter in approved_chapters:
            chapter_text = chapter.read_text(encoding="utf-8")
            if schema_version == 3:
                chapter_id_value = frontmatter(chapter).get("chapter_id")
                if not isinstance(chapter_id_value, str) or not CHAPTER_ID.fullmatch(chapter_id_value):
                    errors.append(f"Approved chapter has invalid canonical chapter_id: {chapter.name}")
                elif chapter.stem != chapter_id_value:
                    errors.append(f"Approved chapter filename does not match chapter_id: {chapter.name}")
            if PLACEHOLDER.search(chapter_text):
                errors.append(f"Approved chapter contains template placeholders: {chapter.name}")
            reports = review_files(root, chapter.stem)
            if not reports:
                errors.append(f"Approved chapter has no matching review report: {chapter.name}")
            elif not any(report_passes(path) for path in reports):
                errors.append(f"Approved chapter has no passing review report: {chapter.name}")
            elif not any(report_passes(path) and report_hard_gates_pass(path) for path in reports):
                errors.append(f"Approved chapter lacks explicit passing hard-gate evidence: {chapter.name}")
            elif schema_version == 3 and not any(
                report_passes(path)
                and report_hard_gates_pass(path)
                and report_target_hash(path) == byte_hash(chapter).lower()
                for path in reports
            ):
                errors.append(f"Approved chapter has no passing review bound to its current hash: {chapter.name}")
            elif review_level == 0 and not any(
                report_passes(path) and report_hard_gates_pass(path) and report_mode(path) == "pass_through"
                for path in reports
            ):
                errors.append(f"Level 0 chapter review must record mode: pass_through: {chapter.name}")

        if phase in {"final_review", "complete"} and planned_chapters > 0 and len(approved_chapters) != planned_chapters:
            errors.append(
                f"{phase} requires exactly {planned_chapters} approved chapters; found {len(approved_chapters)}"
            )
        if schema_version == 3 and phase == "complete":
            if stale_paths:
                errors.append("complete requires stale_artifacts to be empty")
            unfinished_tasks = [
                task_key for task_key, task in state_tasks.items()
                if not isinstance(task, dict) or task.get("status") != "committed"
            ]
            if unfinished_tasks:
                errors.append("complete requires every registered task to be committed: " + ", ".join(unfinished_tasks))
            final_review = state_data.get("final_review", {})
            if not isinstance(final_review, dict):
                errors.append("complete requires final_review mapping")
            else:
                final_manifest = mapped_artifact(
                    root,
                    {"path": final_review.get("manifest_path"), "hash": final_review.get("manifest_hash")},
                    "final_review.manifest",
                    errors,
                )
                final_report = mapped_artifact(
                    root,
                    {"path": final_review.get("report_path"), "hash": final_review.get("report_hash")},
                    "final_review.report",
                    errors,
                )
                if final_manifest is not None:
                    manifest_data = load_yaml(final_manifest)
                    for key in ("open_blockers", "overdue_hooks", "overdue_payoffs", "unresolved_mandatory_questions"):
                        if manifest_data.get(key) != 0:
                            errors.append(f"complete requires final manifest {key}: 0")
                    chapter_entries = manifest_data.get("chapters", [])
                    if not isinstance(chapter_entries, list):
                        errors.append("final manifest chapters must be a list")
                    else:
                        expected_entries: dict[str, dict[str, str]] = {}
                        for chapter in approved_chapters:
                            chapter_id_value = frontmatter(chapter).get("chapter_id")
                            if not isinstance(chapter_id_value, str):
                                continue
                            matching_reports = [
                                report for report in review_files(root, chapter.stem)
                                if report_passes(report)
                                and report_hard_gates_pass(report)
                                and report_target_hash(report) == byte_hash(chapter).lower()
                            ]
                            if not matching_reports:
                                continue
                            report = matching_reports[0]
                            expected_entries[chapter_id_value] = {
                                "chapter_id": chapter_id_value,
                                "path": chapter.relative_to(root).as_posix(),
                                "hash": byte_hash(chapter),
                                "review_path": report.relative_to(root).as_posix(),
                                "review_hash": byte_hash(report),
                            }
                        actual_entries: dict[str, dict] = {}
                        for index, entry in enumerate(chapter_entries):
                            if not isinstance(entry, dict):
                                errors.append(f"final manifest chapter entry {index} must be a mapping")
                                continue
                            chapter_id_value = entry.get("chapter_id")
                            if not isinstance(chapter_id_value, str) or chapter_id_value in actual_entries:
                                errors.append(f"final manifest chapter entry {index} has invalid or duplicate chapter_id")
                                continue
                            actual_entries[chapter_id_value] = entry
                        if set(actual_entries) != set(expected_entries):
                            errors.append("final manifest chapter IDs do not match approved chapters")
                        for chapter_id_value, expected in expected_entries.items():
                            actual = actual_entries.get(chapter_id_value)
                            if actual is not None and any(actual.get(key) != value for key, value in expected.items()):
                                errors.append(f"final manifest entry does not bind current chapter/review bytes: {chapter_id_value}")
                    ledger_bindings = {
                        "outline_hash": root / "outline" / "outline.md",
                        "story_ledger_hash": root / "outline" / "story-ledger.md",
                        "continuity_ledger_hash": root / "canon" / "continuity-ledger.md",
                    }
                    for key, path in ledger_bindings.items():
                        if str(manifest_data.get(key, "")).lower() != byte_hash(path).lower():
                            errors.append(f"final manifest {key} does not match current bytes")
                if final_report is not None:
                    if not report_passes(final_report) or not report_hard_gates_pass(final_report):
                        errors.append("complete requires a passing final review with all hard gates")
                    if final_manifest is not None and report_target_hash(final_report) != byte_hash(final_manifest).lower():
                        errors.append("final review target_hash does not match final manifest bytes")
                checkpoint_value = (
                    str(state_data.get("last_committed_checkpoint"))
                    if state_data.get("last_committed_checkpoint") is not None
                    else None
                )
                if not concrete(checkpoint_value):
                    errors.append("complete requires last_committed_checkpoint")
                else:
                    checkpoint_candidates: list[Path] = []
                    relative_checkpoint = Path(checkpoint_value)
                    if len(relative_checkpoint.parts) > 1:
                        candidate = (root / relative_checkpoint).resolve()
                        try:
                            candidate.relative_to(root / "state" / "checkpoints")
                        except ValueError:
                            candidate = Path()
                        if candidate.is_file():
                            checkpoint_candidates.append(candidate)
                    else:
                        checkpoint_candidates.extend(
                            path for path in (root / "state" / "checkpoints").glob(checkpoint_value + ".*")
                            if path.is_file()
                        )
                    if len(checkpoint_candidates) != 1:
                        errors.append("complete checkpoint must resolve to exactly one file under state/checkpoints")
                    elif final_manifest is not None:
                        checkpoint_text = checkpoint_candidates[0].read_text(encoding="utf-8")
                        if byte_hash(final_manifest) not in checkpoint_text or not re.search(
                            r"(?m)^\s*phase\s*:\s*complete\s*$", checkpoint_text
                        ):
                            errors.append("complete checkpoint is not bound to final manifest hash and complete phase")
                    if final_manifest is not None and manifest_data.get("last_checkpoint") != checkpoint_value:
                        errors.append("final manifest last_checkpoint does not match state")

                if final_manifest is not None:
                    completion_events = [
                        event for event in state_events
                        if event.get("type") in {"project.completed", "novel.completed"}
                        and str(event.get("hash", "")).lower() == byte_hash(final_manifest).lower()
                    ]
                    if not completion_events:
                        errors.append("complete requires a completion event bound to the final manifest hash")

    result = {"ok": not errors, "workspace": str(root), "phase": phase, "errors": errors, "warnings": warnings}
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
