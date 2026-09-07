#!/usr/bin/env python3
"""Inspect a v1 novel workspace or migrate its metadata into a new v2 directory."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

import yaml


V2_FILES = {
    "story-ledger.md": "outline/story-ledger.md",
    "research-proposal.yaml": "research/proposals/_template.yaml",
    "final-manifest.yaml": "final/_manifest-template.yaml",
}
SAFE_RESUME_PHASES = {
    "intake",
    "clarifying",
    "outline_drafting",
    "outline_review",
    "outline_revision",
    "outline_agent_approved",
    "outline_approved",
    "paused",
    "blocked",
}


def digest(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def load_mapping(path: Path) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Expected a YAML mapping: {path}")
    return data


def atomic_yaml(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".migration-tmp")
    temporary.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
        newline="\n",
    )
    os.replace(temporary, path)


def inspect(source: Path) -> dict:
    if not source.is_dir():
        raise ValueError(f"Workspace does not exist: {source}")
    project_path = source / "project.yaml"
    state_path = source / "state" / "run-state.yaml"
    if not project_path.is_file() or not state_path.is_file():
        raise ValueError("Workspace must contain project.yaml and state/run-state.yaml")
    project = load_mapping(project_path)
    state = load_mapping(state_path)
    chapters = sorted(
        path for path in (source / "chapters").glob("*.md")
        if not path.name.startswith("_")
    ) if (source / "chapters").is_dir() else []
    version = int(project.get("schema_version", 1))
    return {
        "schema_version": version,
        "phase": state.get("phase"),
        "missing_v2_files": [
            relative for relative in V2_FILES.values() if not (source / relative).is_file()
        ],
        "approved_chapter_hashes": {
            path.relative_to(source).as_posix(): digest(path) for path in chapters
        },
        "production_requires_rehydration": version == 1 and state.get("phase") not in SAFE_RESUME_PHASES,
    }


def migrate(source: Path, output: Path) -> dict:
    report = inspect(source)
    if report["schema_version"] == 2:
        return {"status": "already_v2", "workspace": str(source), **report}
    if output.exists():
        raise ValueError(f"Output already exists: {output}")
    try:
        output.relative_to(source)
    except ValueError:
        pass
    else:
        raise ValueError("--output cannot be inside the source workspace")

    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{output.name}.migrate-", dir=output.parent)).resolve()
    template = Path(__file__).resolve().parents[1] / "assets" / "novel-template"
    migration_id = "MIG-" + uuid.uuid4().hex[:12]
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    try:
        shutil.copytree(source, staging, dirs_exist_ok=True)
        for source_name, relative in V2_FILES.items():
            target = staging / relative
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(template / source_name, target)
        for relative in ("research/proposals", "learning", "final", "state/checkpoints"):
            (staging / relative).mkdir(parents=True, exist_ok=True)

        project_path = staging / "project.yaml"
        project = load_mapping(project_path)
        project["schema_version"] = 2
        structure = project.setdefault("structure", {})
        planned_chapters = int(structure.get("planned_chapters", 30))
        structure.setdefault("planning_mode", "rolling_wave" if planned_chapters > 24 else "full_book")
        structure.setdefault("detailed_horizon_chapters", 3)
        project.setdefault("quality_profile", {"primary_promises": [], "emphasis": [], "weight_overrides": {}})
        atomic_yaml(project_path, project)

        state_path = staging / "state" / "run-state.yaml"
        state = load_mapping(state_path)
        original_phase = state.get("phase")
        state["schema_version"] = 2
        current = state.setdefault("current_chapter", {})
        outputs = current.setdefault("specialist_outputs", {})
        for role in ("character", "dialogue", "environment"):
            path_value = current.pop(f"{role}_output_path", None)
            hash_value = current.pop(f"{role}_output_hash", None)
            if path_value and hash_value:
                outputs[role] = {"path": path_value, "hash": hash_value}
        state.setdefault("tasks", {})
        state.setdefault("stale_artifacts", [])
        state.setdefault("agent_memory_refs", [])
        state.setdefault("validation_mode", "script")
        state.setdefault(
            "final_review",
            {"manifest_path": None, "manifest_hash": None, "report_path": None, "report_hash": None},
        )
        state["migration"] = {
            "from_schema": 1,
            "migration_id": migration_id,
            "applied_at": now,
            "source_workspace": str(source),
            "source_chapter_hashes": report["approved_chapter_hashes"],
        }
        if original_phase not in SAFE_RESUME_PHASES:
            state["phase"] = "paused"
            state["status"] = "paused"
            state["paused_reason"] = "v1 production artifacts require v2 contract rehydration"
            state["required_input"] = "rehydrate packet/task/hash contracts before resuming production"
            state["next_action"] = "rehydrate_v2_contracts"
            state["next_gate"] = "migration_rehydration"
        checkpoint_id = "CP-" + migration_id
        state["last_committed_checkpoint"] = checkpoint_id
        atomic_yaml(state_path, state)

        sources_path = staging / "research" / "sources.yaml"
        if sources_path.is_file():
            sources = load_mapping(sources_path)
            sources["schema_version"] = 2
            atomic_yaml(sources_path, sources)

        event = {
            "event_id": "E-" + uuid.uuid4().hex[:12],
            "at": now,
            "type": "workspace.migrated",
            "migration_id": migration_id,
            "from_schema": 1,
            "to_schema": 2,
            "actor": "migration_tool",
        }
        events_path = staging / "state" / "events.jsonl"
        existing = events_path.read_text(encoding="utf-8") if events_path.is_file() else ""
        events_path.write_text(existing + json.dumps(event, ensure_ascii=False) + "\n", encoding="utf-8")
        checkpoint = staging / "state" / "checkpoints" / f"{checkpoint_id}.yaml"
        atomic_yaml(
            checkpoint,
            {
                "schema_version": 2,
                "checkpoint_id": checkpoint_id,
                "phase": state["phase"],
                "migration_id": migration_id,
                "approved_chapter_hashes": report["approved_chapter_hashes"],
            },
        )

        after_hashes = {
            path.relative_to(staging).as_posix(): digest(path)
            for path in (staging / "chapters").glob("*.md")
            if not path.name.startswith("_")
        } if (staging / "chapters").is_dir() else {}
        if after_hashes != report["approved_chapter_hashes"]:
            raise RuntimeError("Approved chapter bytes changed during migration")
        staging.replace(output)
    except Exception:
        if staging.exists():
            shutil.rmtree(staging)
        raise
    return {
        "status": "migrated",
        "workspace": str(output),
        "migration_id": migration_id,
        "source_unchanged": True,
        "approved_chapter_hashes_preserved": True,
        "resumable_phase": state["phase"],
        "requires_rehydration": original_phase not in SAFE_RESUME_PHASES,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--inspect", action="store_true")
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--output", type=Path, help="New destination directory; required with --apply")
    args = parser.parse_args()
    source = args.workspace.expanduser().resolve()
    try:
        if args.inspect:
            result = {"status": "inspection", "workspace": str(source), **inspect(source)}
        else:
            if args.output is None:
                raise ValueError("--output is required with --apply")
            result = migrate(source, args.output.expanduser().resolve())
    except (OSError, ValueError, RuntimeError, yaml.YAMLError) as exc:
        print(json.dumps({"status": "error", "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
