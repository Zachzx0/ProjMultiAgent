#!/usr/bin/env python3
"""Safely initialize a multi-agent code-analysis workspace."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
from collections.abc import Iterable, Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from resolve_models import (
    ModelResolutionError,
    resolve_models,
    validate_ladder,
)


from analysis_exchange import initialize as initialize_exchange

SCHEMA_VERSION = 2
NEXT_ACTION = "confirm_scope_and_models"
SLUG_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$", re.ASCII)
WINDOWS_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{number}" for number in range(1, 10)),
    *(f"LPT{number}" for number in range(1, 10)),
}
LANGUAGE_DIRECTORIES = ("cpp", "python", "csharp", "typescript", "go")
PROJECT_ROOT = Path(__file__).resolve().parents[4]

WORKSPACE_DIRECTORIES = (
    "inventory",
    "syntax/manifests",
    *(f"syntax/{language}" for language in LANGUAGE_DIRECTORIES),
    "diagrams/modules",
    "logic/candidates",
    "logic/chains",
    "state",
)

DEFAULT_EXCLUSION_RULES = (
    ".git, .agent-cli and generated code-analyses, novels and animations workspaces",
    "dependency and vendor directories",
    "build, distribution, cache, and coverage output",
    "binary, archive, minified, generated, and vendored files",
    "secrets, tokens, .env files, and other sensitive material",
)


class InitializationError(ValueError):
    """Raised when initialization would be unsafe or inconsistent."""


def _utc_timestamp() -> str:
    return (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def validate_slug(slug: str) -> str:
    """Validate an ASCII path slug that cannot traverse out of its root."""

    if not isinstance(slug, str) or not SLUG_PATTERN.fullmatch(slug):
        raise InitializationError(
            "slug must be 1-128 ASCII letters, digits, hyphens, or underscores "
            "and must start with a letter or digit"
        )
    if slug.upper() in WINDOWS_RESERVED_NAMES:
        raise InitializationError(f"slug {slug!r} is a reserved Windows path name")
    return slug


def _read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise InitializationError(f"cannot read valid JSON from {path}: {exc}") from exc
    if not isinstance(value, dict):
        raise InitializationError(f"expected a JSON object in {path}")
    return value


def _write_json(path: Path, value: Any) -> None:
    _write_text(path, json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n")


def _write_text(path: Path, value: str) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        stream.write(value)


def _ensure_inside(path: Path, root: Path, label: str) -> None:
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise InitializationError(f"{label} must remain inside analysis root {root}") from exc


def _resolved_models(resolution: dict[str, Any]) -> dict[str, str]:
    return {
        role: details["model"]
        for role, details in resolution["roles"].items()
    }


def _model_caps(resolution: dict[str, Any]) -> dict[str, bool]:
    return {
        role: bool(details["capped"])
        for role, details in resolution["roles"].items()
    }


def _existing_workspace(
    target: Path,
    *,
    slug: str,
    source_project: Path,
    base_model: str,
    ladder: Sequence[str],
    mode: str,
    annotation_mode: str,
    animation: str,
    focus: Sequence[str],
) -> dict[str, Any]:
    """Validate an existing workspace without modifying it."""

    required = (
        target / "analysis.json",
        target / "state" / "run-state.json",
        target / "SUMMARY.md",
    )
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise InitializationError(
            "existing target is not a valid analysis workspace; missing: "
            + ", ".join(missing)
        )

    analysis = _read_json(target / "analysis.json")
    if analysis.get("schema_version") != SCHEMA_VERSION:
        raise InitializationError("existing workspace uses an unsupported schema version")
    if analysis.get("slug") != slug:
        raise InitializationError("existing workspace slug does not match the request")
    if analysis.get("source_read_only") is not True:
        raise InitializationError("existing workspace does not preserve source_read_only=true")

    existing_source_value = analysis.get("source_project")
    if not isinstance(existing_source_value, str):
        raise InitializationError("existing workspace has no valid source_project")
    try:
        existing_source = Path(existing_source_value).resolve(strict=True)
    except OSError as exc:
        raise InitializationError(
            "existing workspace source_project no longer resolves"
        ) from exc
    if existing_source != source_project:
        raise InitializationError("existing workspace source_project differs from the request")
    if analysis.get("base_model") != base_model:
        raise InitializationError("existing workspace base_model differs from the request")
    if analysis.get("model_ladder") != list(ladder):
        raise InitializationError("existing workspace model_ladder differs from the request")
    expected_options = {
        "mode": mode,
        "annotation_mode": annotation_mode,
        "animation_policy": animation,
        "focus": list(focus),
    }
    for key, expected_value in expected_options.items():
        if analysis.get(key) != expected_value:
            raise InitializationError(
                f"existing workspace {key} differs from the request"
            )

    expected = resolve_models(base_model, ladder)
    if analysis.get("model_resolution") != expected:
        raise InitializationError("existing workspace model mapping is inconsistent")
    if analysis.get("resolved_models") != _resolved_models(expected):
        raise InitializationError("existing workspace direct role mapping is inconsistent")

    state = _read_json(target / "state" / "run-state.json")
    next_action = state.get("next_action", analysis.get("next_action", NEXT_ACTION))
    return {
        "next_action": next_action,
        "status": "resumed",
        "workspace": str(target),
    }


def _populate_workspace(
    workspace: Path,
    *,
    slug: str,
    source_project: Path,
    base_model: str,
    ladder: Sequence[str],
    mode: str,
    annotation_mode: str,
    animation: str,
    focus: Sequence[str],
) -> None:
    created_at = _utc_timestamp()
    resolution = resolve_models(base_model, ladder)

    for relative in WORKSPACE_DIRECTORIES:
        (workspace / relative).mkdir(parents=True, exist_ok=False)

    analysis = {
        "annotation_mode": annotation_mode,
        "animation_policy": animation,
        "base_model": base_model,
        "created_at": created_at,
        "confirmed_model_ladder": list(ladder),
        "exclusion_rules": list(DEFAULT_EXCLUSION_RULES),
        "focus": list(focus),
        "mode": mode,
        "model_capped": _model_caps(resolution),
        "model_ladder": list(ladder),
        "model_resolution": resolution,
        "next_action": NEXT_ACTION,
        "original_base_model": base_model,
        "role_model_mapping": _resolved_models(resolution),
        "resolved_models": _resolved_models(resolution),
        "schema_version": SCHEMA_VERSION,
        "run_id": "CA-" + slug,
        "scope": {
            "exclude": [],
            "include": [],
            "status": "pending_confirmation",
        },
        "slug": slug,
        "source_project": str(source_project),
        "source_revision": "unavailable",
        "source_read_only": True,
        "user_focus": list(focus),
        "workspace_status": "initialized",
    }
    _write_json(workspace / "analysis.json", analysis)
    initialize_exchange(workspace, analysis["run_id"])

    decisions = f"""# 分析决策记录

- 分析标识：{slug}
- 源项目（只读）：{source_project}
- 运行模式：{mode}
- 注释模式：{annotation_mode}
- 动画策略：{animation}
- 基础模型：{base_model}
- 下一步：{NEXT_ACTION}

## 范围与模型确认

<!-- ANALYSIS_PLACEHOLDER:SCOPE_AND_MODELS -->
总控 Agent 在开始派发语法分析任务前，记录与用户确认的模块范围、排除项、关注点和模型级别。

## 用户关注点

<!-- ANALYSIS_PLACEHOLDER:FOCUS -->
{os.linesep.join(f"- {item}" for item in focus) if focus else "- 尚未指定"}
"""
    _write_text(workspace / "decisions.md", decisions.replace(os.linesep, "\n"))

    project_tree = """# 项目目录结构

<!-- ANALYSIS_PLACEHOLDER:PROJECT_TREE -->
总控 Agent 在确认范围后写入筛选后的目录树；每个关键目录附一句职责说明。
"""
    _write_text(workspace / "inventory" / "project-tree.md", project_tree)

    _write_json(
        workspace / "inventory" / "files.json",
        {
            "files": [],
            "generated_at": created_at,
            "schema_version": SCHEMA_VERSION,
            "source_root": str(source_project),
            "source_project": str(source_project),
        },
    )
    _write_json(
        workspace / "syntax" / "manifests" / "index.json",
        {
            "assignments": [],
            "languages": {language: [] for language in LANGUAGE_DIRECTORIES},
            "schema_version": SCHEMA_VERSION,
        },
    )

    _write_text(
        workspace / "diagrams" / "class-diagram.md",
        """# 整体类图

<!-- ANALYSIS_PLACEHOLDER:CLASS_DIAGRAM -->
等待 class_diagram_renderer 根据已冻结的语法分析产物生成 Mermaid classDiagram 和源码证据表。
""",
    )
    _write_text(
        workspace / "logic" / "reasoning-chains.md",
        """# 逻辑推理链集合

<!-- ANALYSIS_PLACEHOLDER:REASONING_CHAINS -->
等待 logic_analyst 汇总具有稳定 LC-xxx ID 的源码调用链候选。
""",
    )
    _write_json(
        workspace / "logic" / "selection.json",
        {
            "candidate_ids": [],
            "director_nominated_ids": [],
            "schema_version": SCHEMA_VERSION,
            "selected_at": None,
            "selection_evidence": [],
            "selection_mode": mode,
            "user_selected_ids": [],
        },
    )

    _write_json(
        workspace / "state" / "run-state.json",
        {
            "animation": {
                "decisions": {},
                "policy": animation,
                "required": animation == "always",
            },
            "completed_gates": [],
            "completed_task_ids": [],
            "director_nominated_chain_ids": [],
            "failed_task_ids": [],
            "next_action": NEXT_ACTION,
            "phase": "initialized",
            "schema_version": SCHEMA_VERSION,
            "selected_chain_ids": [],
            "source_snapshot": {
                "captured_at": created_at,
                "revision": "unavailable",
                "sha256": None,
            },
            "updated_at": created_at,
        },
    )

    template = (
        Path(__file__).resolve().parent.parent
        / "assets"
        / "analysis-template"
        / "SUMMARY.md"
    )
    try:
        summary = template.read_text(encoding="utf-8")
    except OSError as exc:
        raise InitializationError(f"cannot read summary template {template}: {exc}") from exc
    project_name = source_project.name or slug
    summary = summary.replace(
        "# 项目代码分析总结",
        f"# {project_name} 代码分析总结",
        1,
    )
    _write_text(workspace / "SUMMARY.md", summary)


def initialize_analysis(
    *,
    slug: str,
    source_project: str | os.PathLike[str],
    base_model: str,
    root: str | os.PathLike[str] | None = None,
    model_ladder: Sequence[str] | None = None,
    mode: str = "interactive",
    annotation_mode: str = "indexed",
    animation: str = "auto",
    focus: Sequence[str] = (),
    if_exists: str = "error",
) -> dict[str, Any]:
    """Create or safely resume one analysis workspace."""

    slug = validate_slug(slug)
    if mode not in {"interactive", "autopilot"}:
        raise InitializationError("mode must be interactive or autopilot")
    if annotation_mode not in {"indexed", "full", "structural"}:
        raise InitializationError("annotation_mode must be indexed, full or structural")
    if animation not in {"auto", "always", "never"}:
        raise InitializationError("animation must be auto, always, or never")
    if if_exists not in {"resume", "error"}:
        raise InitializationError("if_exists must be resume or error")

    normalized_focus: list[str] = []
    for item in focus:
        if not isinstance(item, str) or not item.strip():
            raise InitializationError("each focus value must be a non-empty string")
        normalized_focus.append(item.strip())

    try:
        ladder = validate_ladder(model_ladder)
        resolve_models(base_model, ladder)
    except ModelResolutionError as exc:
        raise InitializationError(str(exc)) from exc

    try:
        source = Path(source_project).expanduser().resolve(strict=True)
    except OSError as exc:
        raise InitializationError(f"source project does not exist: {source_project}") from exc
    if not source.is_dir():
        raise InitializationError(f"source project is not a directory: {source}")

    project_root = PROJECT_ROOT.resolve(strict=True)
    allowed_root = (project_root / "code-analyses").resolve(strict=False)
    _ensure_inside(allowed_root, project_root, "project analysis root")
    analysis_root = (
        allowed_root if root is None else Path(root).expanduser().resolve(strict=False)
    )
    _ensure_inside(
        analysis_root,
        allowed_root,
        "--root (it must be code-analyses or one of its descendants)",
    )
    if analysis_root.exists() and not analysis_root.is_dir():
        raise InitializationError(f"analysis root is not a directory: {analysis_root}")
    analysis_root.mkdir(parents=True, exist_ok=True)
    analysis_root = analysis_root.resolve(strict=True)

    target = analysis_root / slug
    resolved_target = target.resolve(strict=False)
    _ensure_inside(resolved_target, analysis_root, "target workspace")

    if target.exists() or target.is_symlink():
        if if_exists == "error":
            raise InitializationError(f"target workspace already exists: {target}")
        if target.is_symlink() or not target.is_dir():
            raise InitializationError("existing target must be a real workspace directory")
        return _existing_workspace(
            target.resolve(strict=True),
            slug=slug,
            source_project=source,
            base_model=base_model,
            ladder=ladder,
            mode=mode,
            annotation_mode=annotation_mode,
            animation=animation,
            focus=normalized_focus,
        )

    temporary = Path(
        tempfile.mkdtemp(prefix=f".{slug}.init-", dir=str(analysis_root))
    ).resolve(strict=True)
    _ensure_inside(temporary, analysis_root, "temporary workspace")
    try:
        _populate_workspace(
            temporary,
            slug=slug,
            source_project=source,
            base_model=base_model,
            ladder=ladder,
            mode=mode,
            annotation_mode=annotation_mode,
            animation=animation,
            focus=normalized_focus,
        )
        # Rename is atomic on the same filesystem and fails rather than merging
        # if another initializer wins the destination concurrently.
        temporary.rename(target)
    except Exception:
        if temporary.exists() and temporary.parent == analysis_root:
            shutil.rmtree(temporary)
        raise

    return {
        "next_action": NEXT_ACTION,
        "status": "created",
        "workspace": str(target.resolve(strict=True)),
    }


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Initialize code-analyses/<slug> without modifying source code."
    )
    parser.add_argument("--slug", required=True)
    parser.add_argument("--source-project", required=True)
    parser.add_argument("--base-model", required=True)
    parser.add_argument(
        "--root",
        help=(
            "Analysis root beneath this project's code-analyses directory "
            "(defaults to that directory); the slug is created beneath it."
        ),
    )
    parser.add_argument(
        "--model-ladder",
        nargs="+",
        metavar="MODEL",
        help="Optional ordered model ladder from lowest to highest.",
    )
    parser.add_argument(
        "--mode",
        choices=("interactive", "autopilot"),
        default="interactive",
    )
    parser.add_argument(
        "--annotation-mode",
        choices=("indexed", "full", "structural"),
        default="indexed",
    )
    parser.add_argument(
        "--animation",
        choices=("auto", "always", "never"),
        default="auto",
    )
    parser.add_argument(
        "--focus",
        action="append",
        default=[],
        help="User focus area (repeatable).",
    )
    parser.add_argument(
        "--if-exists",
        choices=("resume", "error"),
        default="error",
    )
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    args = _parser().parse_args(list(argv) if argv is not None else None)
    try:
        result = initialize_analysis(
            slug=args.slug,
            source_project=args.source_project,
            base_model=args.base_model,
            root=args.root,
            model_ladder=args.model_ladder,
            mode=args.mode,
            annotation_mode=args.annotation_mode,
            animation=args.animation,
            focus=args.focus,
            if_exists=args.if_exists,
        )
    except (InitializationError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
