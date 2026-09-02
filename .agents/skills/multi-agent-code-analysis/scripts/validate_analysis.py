#!/usr/bin/env python3
"""Validate the structure and final completeness of an analysis workspace."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections.abc import Iterable, Sequence
from pathlib import Path, PurePosixPath
from typing import Any

from resolve_models import ModelResolutionError, resolve_models


REQUIRED_DIRECTORIES = (
    "inventory",
    "syntax/manifests",
    "syntax/cpp",
    "syntax/python",
    "syntax/csharp",
    "syntax/typescript",
    "syntax/go",
    "diagrams/modules",
    "logic/candidates",
    "logic/chains",
    "state",
)

REQUIRED_FILES = (
    "analysis.json",
    "decisions.md",
    "inventory/project-tree.md",
    "inventory/files.json",
    "syntax/manifests/index.json",
    "diagrams/class-diagram.md",
    "logic/reasoning-chains.md",
    "logic/selection.json",
    "state/run-state.json",
    "SUMMARY.md",
)

SUMMARY_HEADING_ALIASES = (
    {"一句话描述"},
    {"文件夹结构以及对应的描述", "文件夹结构以及对应描述"},
    {"类图"},
    {
        "总控认为重要以及用户主动选择的逻辑推理链描述",
        "重点逻辑调用链",
        "重要逻辑推理链",
    },
)

SUPPORTED_SUFFIXES = {
    ".c": "cpp",
    ".cc": "cpp",
    ".cpp": "cpp",
    ".cxx": "cpp",
    ".h": "cpp",
    ".hh": "cpp",
    ".hpp": "cpp",
    ".hxx": "cpp",
    ".inl": "cpp",
    ".ipp": "cpp",
    ".py": "python",
    ".pyi": "python",
    ".cs": "csharp",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".go": "go",
}

LANGUAGE_ALIASES = {
    "c": "cpp",
    "c++": "cpp",
    "cpp": "cpp",
    "python": "python",
    "py": "python",
    "c#": "csharp",
    "csharp": "csharp",
    "cs": "csharp",
    "typescript": "typescript",
    "ts": "typescript",
    "tsx": "typescript",
    "go": "go",
    "golang": "go",
}

INVENTORY_CLASSIFICATIONS = {
    "included",
    "excluded",
    "unsupported",
    "binary",
    "generated",
    "sensitive_skipped",
}
INVENTORY_ENTRY_FIELDS = {
    "source_path",
    "normalized_path",
    "language",
    "classification",
    "sha256",
    "line_count",
    "shard_id",
    "output_path",
    "exclusion_reason",
}
LC_ID_PATTERN = re.compile(r"^LC-[0-9]{3,}$")
VALID_PHASES = {
    "initialized",
    "await_model_scope_confirmation",
    "inventory",
    "syntax_analysis",
    "class_and_logic_analysis",
    "await_chain_selection",
    "chain_deep_dive",
    "summary_validation",
    "complete",
    "blocked",
}
PLACEHOLDER_PATTERN = re.compile(
    r"ANALYSIS_PLACEHOLDER:|TEMPLATE_PLACEHOLDER:|"
    r"<!--\s*(?:PLACEHOLDER|TBD)(?:\s|:)",
    re.IGNORECASE,
)


def _record(
    collection: list[dict[str, str]],
    code: str,
    message: str,
    path: str | None = None,
) -> None:
    item = {"code": code, "message": message}
    if path is not None:
        item["path"] = path
    collection.append(item)


def _load_json(
    path: Path,
    relative: str,
    errors: list[dict[str, str]],
) -> dict[str, Any] | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        _record(errors, "invalid_json", f"cannot read a JSON object: {exc}", relative)
        return None
    if not isinstance(value, dict):
        _record(errors, "invalid_json_type", "top-level JSON value must be an object", relative)
        return None
    return value


def _read_text(
    path: Path,
    relative: str,
    errors: list[dict[str, str]],
) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        _record(errors, "unreadable_text", f"cannot read UTF-8 text: {exc}", relative)
        return None


def _relative_reference(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    normalized = value.strip().replace("\\", "/")
    path = PurePosixPath(normalized)
    if path.is_absolute() or re.match(r"^[A-Za-z]:", normalized):
        return None
    if any(part in {"", ".", ".."} for part in path.parts):
        return None
    return path.as_posix()


def _inside_workspace(workspace: Path, relative: str) -> Path | None:
    candidate = (workspace / Path(relative)).resolve(strict=False)
    try:
        candidate.relative_to(workspace)
    except ValueError:
        return None
    return candidate


def _inside_source(source: Path, relative: str) -> Path | None:
    candidate = (source / Path(relative)).resolve(strict=False)
    try:
        candidate.relative_to(source)
    except ValueError:
        return None
    return candidate


def _contains_mermaid(text: str, diagram_type: str) -> bool:
    fence = re.escape(chr(96) * 3)
    blocks = re.findall(
        fence + r"mermaid[^\n]*\n(.*?)" + fence,
        text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    patterns = {
        "class": re.compile(r"^\s*classDiagram\b", re.IGNORECASE),
        "flowchart": re.compile(
            r"^\s*(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)\b",
            re.IGNORECASE,
        ),
        "sequence": re.compile(r"^\s*sequenceDiagram\b", re.IGNORECASE),
    }
    return any(patterns[diagram_type].search(block) for block in blocks)


def _summary_headings(text: str) -> list[str]:
    return [
        match.group(1).strip()
        for match in re.finditer(r"^##\s+(.+?)\s*$", text, flags=re.MULTILINE)
    ]


def _heading_matches(position: int, heading: str) -> bool:
    match = re.fullmatch(r"([1-4])\s*[.、,，]\s*(.+)", heading)
    if not match or int(match.group(1)) != position:
        return False
    return match.group(2).strip() in SUMMARY_HEADING_ALIASES[position - 1]


def _extract_ids(value: Any) -> tuple[list[str], list[str]]:
    """Return selected IDs plus malformed non-empty entries."""

    if isinstance(value, dict):
        for key in (
            "selected",
            "selected_ids",
            "selected_logic_chains",
            "selected_chain_ids",
            "user_selected_ids",
            "chains",
        ):
            if key in value:
                return _extract_ids(value[key])
        return [], []
    if value is None:
        return [], []
    if not isinstance(value, list):
        return [], [repr(value)]

    selected: list[str] = []
    malformed: list[str] = []
    for entry in value:
        if isinstance(entry, str):
            chain_id = entry.strip()
        elif isinstance(entry, dict):
            candidate = entry.get("id", entry.get("chain_id"))
            chain_id = candidate.strip() if isinstance(candidate, str) else ""
        else:
            chain_id = ""
        if chain_id:
            selected.append(chain_id)
        else:
            malformed.append(repr(entry))
    return selected, malformed


def _selection_file_ids(value: Any) -> tuple[list[str], list[str]]:
    if not isinstance(value, dict):
        return _extract_ids(value)

    selected: list[str] = []
    malformed: list[str] = []
    found_current_fields = False
    for key in ("user_selected_ids", "director_nominated_ids"):
        if key in value:
            found_current_fields = True
            ids, invalid = _extract_ids(value[key])
            selected.extend(ids)
            malformed.extend(invalid)
    if found_current_fields:
        return list(dict.fromkeys(selected)), malformed
    return _extract_ids(value)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _source_line_count(path: Path) -> int:
    return len(path.read_bytes().splitlines())


def _walk_dicts(value: Any) -> Iterable[dict[str, Any]]:
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_dicts(child)


def _coverage_values(record: dict[str, Any]) -> tuple[Any, Any]:
    line_count = record.get("source_line_count")
    ranges = record.get("covered_line_ranges")
    coverage = record.get("coverage")
    if isinstance(coverage, dict):
        if line_count is None:
            line_count = coverage.get("source_line_count")
        if ranges is None:
            ranges = coverage.get("covered_line_ranges")
    return line_count, ranges


def _manifest_coverage_index(
    workspace: Path,
    errors: list[dict[str, str]],
) -> dict[str, tuple[Any, Any]]:
    records: dict[str, tuple[Any, Any]] = {}
    manifests_root = workspace / "syntax" / "manifests"
    if not manifests_root.is_dir():
        return records
    for path in sorted(manifests_root.rglob("*.json"), key=lambda item: item.as_posix()):
        relative = path.relative_to(workspace).as_posix()
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError) as exc:
            _record(errors, "invalid_manifest_json", f"cannot read manifest JSON: {exc}", relative)
            continue
        for record in _walk_dicts(value):
            keyed_coverage = record.get("coverage")
            if isinstance(keyed_coverage, dict):
                for source_key, coverage_record in keyed_coverage.items():
                    source_relative = _relative_reference(source_key)
                    if (
                        source_relative is None
                        or PurePosixPath(source_relative).suffix.lower()
                        not in SUPPORTED_SUFFIXES
                        or not isinstance(coverage_record, dict)
                    ):
                        continue
                    line_count, ranges = _coverage_values(coverage_record)
                    if line_count is not None or ranges is not None:
                        records[source_relative.casefold()] = (line_count, ranges)
            source_value = record.get(
                "source_path",
                record.get("normalized_path", record.get("path")),
            )
            source_relative = _relative_reference(source_value)
            if source_relative is None:
                continue
            line_count, ranges = _coverage_values(record)
            if line_count is not None or ranges is not None:
                records[source_relative.casefold()] = (line_count, ranges)
    return records


def _validate_full_coverage(
    *,
    source_relative: str,
    source_file: Path,
    entry: dict[str, Any],
    manifest_coverage: dict[str, tuple[Any, Any]],
    location: str,
    errors: list[dict[str, str]],
) -> None:
    source_line_count, covered_ranges = _coverage_values(entry)
    manifest_line_count, manifest_ranges = manifest_coverage.get(
        source_relative.casefold(),
        (None, None),
    )
    if source_line_count is None:
        source_line_count = manifest_line_count
    if covered_ranges is None:
        covered_ranges = manifest_ranges

    if isinstance(source_line_count, bool) or not isinstance(source_line_count, int):
        _record(
            errors,
            "source_line_count_missing",
            "full annotation requires an integer source_line_count",
            location,
        )
        return
    if source_line_count < 0:
        _record(
            errors,
            "source_line_count_invalid",
            "source_line_count cannot be negative",
            location,
        )
        return

    try:
        actual_line_count = _source_line_count(source_file)
    except OSError as exc:
        _record(errors, "source_read_failed", f"cannot count source lines: {exc}", location)
        return
    if source_line_count != actual_line_count:
        _record(
            errors,
            "source_line_count_mismatch",
            f"recorded {source_line_count} lines but source has {actual_line_count}",
            location,
        )

    if not isinstance(covered_ranges, list):
        _record(
            errors,
            "covered_line_ranges_missing",
            "full annotation requires covered_line_ranges",
            location,
        )
        return
    if source_line_count == 0:
        if covered_ranges:
            _record(
                errors,
                "covered_line_ranges_invalid",
                "an empty source file must have no covered ranges",
                location,
            )
        return

    expected_start = 1
    for range_index, covered in enumerate(covered_ranges):
        if not isinstance(covered, dict):
            _record(
                errors,
                "covered_line_range_invalid",
                f"range {range_index} must be an object",
                location,
            )
            return
        start = covered.get("start")
        end = covered.get("end")
        if (
            isinstance(start, bool)
            or isinstance(end, bool)
            or not isinstance(start, int)
            or not isinstance(end, int)
            or start < 1
            or end < start
            or end > source_line_count
        ):
            _record(
                errors,
                "covered_line_range_invalid",
                f"range {range_index} is outside 1..{source_line_count} or reversed",
                location,
            )
            return
        if start != expected_start:
            kind = "overlaps or is out of order" if start < expected_start else "leaves a gap"
            _record(
                errors,
                "covered_line_ranges_incomplete",
                f"range {range_index} {kind} at line {expected_start}",
                location,
            )
            return
        expected_start = end + 1
    if expected_start != source_line_count + 1:
        _record(
            errors,
            "covered_line_ranges_incomplete",
            f"coverage ends at line {expected_start - 1}, expected {source_line_count}",
            location,
        )


def _inventory_included(entry: dict[str, Any]) -> bool:
    if isinstance(entry.get("included"), bool):
        return bool(entry["included"])
    if isinstance(entry.get("include"), bool):
        return bool(entry["include"])
    for key in ("classification", "status", "inclusion_status", "scope_status"):
        value = entry.get(key)
        if isinstance(value, str):
            return value.strip().lower() in {"include", "included", "selected"}
    return False


def _inventory_language(entry: dict[str, Any], source_path: str) -> str | None:
    declared = entry.get("language")
    if isinstance(declared, str):
        normalized = LANGUAGE_ALIASES.get(declared.strip().lower())
        if normalized is not None:
            return normalized
    return SUPPORTED_SUFFIXES.get(PurePosixPath(source_path).suffix.lower())


def _analysis_doc_reference(entry: dict[str, Any]) -> str | None:
    for key in (
        "analysis_doc",
        "analysis_path",
        "report_path",
        "output_path",
        "target_analysis_path",
        "target_report_path",
        "target_path",
    ):
        if key in entry:
            return _relative_reference(entry[key])
    return None


def _animation_requirements(
    state: dict[str, Any],
    selected: Sequence[str],
    errors: list[dict[str, str]],
) -> dict[str, dict[str, Any]]:
    animation = state.get("animation")
    if not isinstance(animation, dict):
        animation = {}
    policy = animation.get("policy", state.get("animation_policy", "auto"))
    if policy not in {"auto", "always", "never"}:
        _record(
            errors,
            "invalid_animation_policy",
            "state animation policy must be auto, always, or never",
            "state/run-state.json",
        )
        policy = "auto"

    global_fallback = (
        animation.get("fallback") is True
        or str(animation.get("execution_mode", "")).lower() == "fallback"
        or str(animation.get("mode", "")).lower() == "fallback"
    )
    requirements: dict[str, dict[str, Any]] = {}
    if policy == "always" or animation.get("required") is True:
        for chain_id in selected:
            requirements[chain_id] = {"fallback": global_fallback, "path": None}
    if policy == "never" and animation.get("required") is True:
        _record(
            errors,
            "animation_policy_conflict",
            "animation is required while policy is never",
            "state/run-state.json",
        )

    decisions = animation.get("decisions", state.get("animation_decisions", {}))
    normalized_decisions: list[tuple[str, Any]] = []
    if isinstance(decisions, dict):
        normalized_decisions.extend((str(key), value) for key, value in decisions.items())
    elif isinstance(decisions, list):
        for decision in decisions:
            if isinstance(decision, dict):
                identifier = decision.get("id", decision.get("chain_id"))
                if isinstance(identifier, str):
                    normalized_decisions.append((identifier, decision))

    for chain_id, decision in normalized_decisions:
        required = False
        explicit_path: str | None = None
        fallback = global_fallback
        if isinstance(decision, str):
            required = decision.strip().lower() not in {"", "none", "never", "skip"}
        elif isinstance(decision, bool):
            required = decision
        elif isinstance(decision, dict):
            for key in ("required", "generate", "needed", "selected"):
                if isinstance(decision.get(key), bool):
                    required = bool(decision[key])
                    break
            else:
                kind = decision.get("type", decision.get("dimension"))
                required = isinstance(kind, str) and kind.lower() in {"2d", "3d"}
            fallback = (
                fallback
                or decision.get("fallback") is True
                or str(decision.get("execution_mode", "")).lower() == "fallback"
                or str(decision.get("mode", "")).lower() == "fallback"
            )
            raw_path = decision.get("path", decision.get("index"))
            if raw_path is not None:
                explicit_path = _relative_reference(raw_path)
                if explicit_path is None:
                    _record(
                        errors,
                        "invalid_animation_path",
                        f"{chain_id} animation path must be a safe relative path",
                        "state/run-state.json",
                    )
                elif PurePosixPath(explicit_path).name.lower() != "index.html":
                    _record(
                        errors,
                        "invalid_animation_path",
                        f"{chain_id} animation artifact must be an index.html",
                        "state/run-state.json",
                    )

        if required:
            if not LC_ID_PATTERN.fullmatch(chain_id):
                _record(
                    errors,
                    "invalid_animation_lc_id",
                    f"animation decision uses invalid chain id {chain_id!r}",
                    "state/run-state.json",
                )
            if policy == "never":
                _record(
                    errors,
                    "animation_policy_conflict",
                    f"{chain_id} requires animation while policy is never",
                    "state/run-state.json",
                )
            requirements[chain_id] = {
                "fallback": fallback,
                "path": explicit_path,
            }

    return requirements


def _validate_animation_html(
    path: Path,
    relative: str,
    errors: list[dict[str, str]],
) -> None:
    text = _read_text(path, relative, errors)
    if text is None:
        return
    lowered = text.lower()
    namespace_stripped = lowered.replace(
        "http://www.w3.org/2000/svg",
        "",
    ).replace(
        "http://www.w3.org/1999/xhtml",
        "",
    )

    remote_patterns = (
        r"https?://",
        r"\b(?:src|href)\s*=\s*[\"']\s*//",
        r"url\s*\(\s*[\"']?\s*//",
        r"<script\b[^>]*\bsrc\s*=",
        r"<link\b[^>]*\bhref\s*=",
        r"@import\b",
        r"\b(?:cdnjs|jsdelivr|unpkg|cdn\.)\b",
    )
    for pattern in remote_patterns:
        if re.search(pattern, namespace_stripped, flags=re.IGNORECASE):
            _record(
                errors,
                "animation_not_offline",
                "animation contains an external, CDN, or remote resource reference",
                relative,
            )
            break

    controls = {
        "play": r"\bplay\b|播放",
        "pause": r"\bpause\b|暂停",
        "previous": r"\bprev(?:ious)?\b|上一步",
        "next": r"\bnext\b|下一步",
        "reset": r"\breset\b|重置",
        "speed": r"\bspeed\b|速度",
    }
    missing_controls = [
        name
        for name, pattern in controls.items()
        if not re.search(pattern, lowered, flags=re.IGNORECASE)
    ]
    if missing_controls:
        _record(
            errors,
            "animation_controls_missing",
            "animation lacks controls: " + ", ".join(missing_controls),
            relative,
        )
    if "prefers-reduced-motion" not in lowered:
        _record(
            errors,
            "animation_reduced_motion_missing",
            "animation must support prefers-reduced-motion",
            relative,
        )
    if not re.search(r"\b(?:keydown|keyup|onkeydown|accesskey)\b", lowered):
        _record(
            errors,
            "animation_keyboard_missing",
            "animation must expose keyboard operation",
            relative,
        )
    if re.search(r"[A-Za-z]:\\(?:Users|home)\\", text):
        _record(
            errors,
            "animation_local_path_exposed",
            "animation embeds an absolute local path",
            relative,
        )


def validate_analysis(
    workspace_value: str | Path,
    *,
    final: bool = False,
) -> dict[str, Any]:
    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    workspace = Path(workspace_value).expanduser().resolve(strict=False)
    details: dict[str, Any] = {
        "included_supported_files": 0,
        "inventory_files": 0,
        "selected_logic_chains": [],
    }

    if not workspace.is_dir():
        _record(errors, "workspace_missing", "workspace is not an existing directory", ".")
        return {
            "details": details,
            "errors": errors,
            "final": final,
            "valid": False,
            "warnings": warnings,
            "workspace": str(workspace),
        }
    workspace = workspace.resolve(strict=True)

    for relative in REQUIRED_DIRECTORIES:
        path = workspace / relative
        if not path.is_dir() or path.is_symlink():
            _record(errors, "missing_directory", "required real directory is missing", relative)
    for relative in REQUIRED_FILES:
        path = workspace / relative
        if not path.is_file() or path.is_symlink():
            _record(errors, "missing_file", "required real file is missing", relative)

    analysis = (
        _load_json(workspace / "analysis.json", "analysis.json", errors)
        if (workspace / "analysis.json").is_file()
        else None
    )
    state = (
        _load_json(workspace / "state" / "run-state.json", "state/run-state.json", errors)
        if (workspace / "state" / "run-state.json").is_file()
        else None
    )
    inventory = (
        _load_json(workspace / "inventory" / "files.json", "inventory/files.json", errors)
        if (workspace / "inventory" / "files.json").is_file()
        else None
    )
    selection = (
        _load_json(workspace / "logic" / "selection.json", "logic/selection.json", errors)
        if (workspace / "logic" / "selection.json").is_file()
        else None
    )

    source_root: Path | None = None
    annotation_mode: str | None = None
    if analysis is not None:
        if analysis.get("source_read_only") is not True:
            _record(
                errors,
                "source_not_read_only",
                "analysis.json must record source_read_only as true",
                "analysis.json",
            )
        source_value = analysis.get("source_project")
        if not isinstance(source_value, str) or not Path(source_value).is_absolute():
            _record(
                errors,
                "invalid_source_project",
                "source_project must be an absolute directory path",
                "analysis.json",
            )
        else:
            source_root = Path(source_value).resolve(strict=False)
            if not source_root.is_dir():
                _record(
                    errors,
                    "source_project_missing",
                    "recorded source_project directory does not exist",
                    "analysis.json",
                )

        base_model = analysis.get("original_base_model", analysis.get("base_model"))
        ladder = analysis.get("confirmed_model_ladder", analysis.get("model_ladder"))
        if not isinstance(base_model, str) or not isinstance(ladder, list):
            _record(
                errors,
                "invalid_model_configuration",
                "original base model and ordered model ladder are required",
                "analysis.json",
            )
        else:
            try:
                expected_resolution = resolve_models(base_model, ladder)
            except ModelResolutionError as exc:
                _record(errors, "invalid_model_configuration", str(exc), "analysis.json")
            else:
                expected_models = {
                    role: value["model"]
                    for role, value in expected_resolution["roles"].items()
                }
                expected_caps = {
                    role: bool(value["capped"])
                    for role, value in expected_resolution["roles"].items()
                }
                if analysis.get("model_resolution") != expected_resolution:
                    _record(
                        errors,
                        "model_resolution_mismatch",
                        "model_resolution does not recompute from the original base",
                        "analysis.json",
                    )
                for key in ("resolved_models", "role_model_mapping"):
                    if analysis.get(key) != expected_models:
                        _record(
                            errors,
                            "role_model_mapping_mismatch",
                            f"{key} does not match the recomputed role models",
                            "analysis.json",
                        )
                if analysis.get("model_capped") != expected_caps:
                    _record(
                        errors,
                        "model_cap_mapping_mismatch",
                        "model_capped does not match recomputed cap states",
                        "analysis.json",
                    )
                details["resolved_models"] = expected_models

        annotation_mode = analysis.get("annotation_mode")
        if annotation_mode not in {"full", "structural"}:
            _record(
                errors,
                "invalid_annotation_mode",
                "annotation_mode must be full or structural",
                "analysis.json",
            )
        if analysis.get("animation_policy") not in {"auto", "always", "never"}:
            _record(
                errors,
                "invalid_animation_policy",
                "animation_policy must be auto, always, or never",
                "analysis.json",
            )

    if state is not None:
        phase = state.get("phase")
        if not isinstance(phase, str) or not phase:
            _record(errors, "invalid_phase", "state phase must be a non-empty string", "state/run-state.json")
        elif phase not in VALID_PHASES:
            _record(
                errors,
                "invalid_phase",
                f"state phase {phase!r} is outside the allowed phase enumeration",
                "state/run-state.json",
            )
        elif final and phase != "complete":
            _record(
                errors,
                "phase_not_complete",
                "final validation requires state phase complete",
                "state/run-state.json",
            )
        for field in (
            "completed_task_ids",
            "failed_task_ids",
            "selected_chain_ids",
            "director_nominated_chain_ids",
        ):
            if not isinstance(state.get(field), list):
                _record(
                    errors,
                    "invalid_state_field",
                    f"{field} must be a list",
                    "state/run-state.json",
                )
        if not isinstance(state.get("source_snapshot"), dict):
            _record(
                errors,
                "invalid_state_field",
                "source_snapshot must be an object",
                "state/run-state.json",
            )
        if not isinstance(state.get("next_action"), str) or not state.get("next_action"):
            _record(
                errors,
                "invalid_state_field",
                "next_action must be a non-empty string",
                "state/run-state.json",
            )
        if not isinstance(state.get("updated_at"), str) or not state.get("updated_at"):
            _record(
                errors,
                "invalid_state_field",
                "updated_at must be a non-empty timestamp string",
                "state/run-state.json",
            )
        elif not final and phase != "complete":
            _record(
                warnings,
                "phase_in_progress",
                f"workspace phase is {phase!r}",
                "state/run-state.json",
            )

    inventory_entries: list[Any] = []
    if inventory is not None:
        inventory_source = inventory.get("source_root")
        if not isinstance(inventory_source, str) or not Path(inventory_source).is_absolute():
            _record(
                errors,
                "invalid_inventory_source_root",
                "inventory source_root must be an absolute path",
                "inventory/files.json",
            )
        elif source_root is not None and Path(inventory_source).resolve(strict=False) != source_root:
            _record(
                errors,
                "inventory_source_root_mismatch",
                "inventory source_root differs from analysis source_project",
                "inventory/files.json",
            )
        raw_entries = inventory.get("files")
        if not isinstance(raw_entries, list):
            _record(
                errors,
                "invalid_inventory",
                "inventory files must be a list",
                "inventory/files.json",
            )
        else:
            inventory_entries = raw_entries
            details["inventory_files"] = len(raw_entries)
            if not raw_entries:
                _record(
                    warnings,
                    "empty_inventory",
                    "source inventory is still empty",
                    "inventory/files.json",
                )

    manifest_coverage = (
        _manifest_coverage_index(workspace, errors)
        if final and annotation_mode == "full"
        else {}
    )

    seen_sources: set[str] = set()
    seen_docs: set[str] = set()
    included_supported = 0
    for index, raw_entry in enumerate(inventory_entries):
        location = f"inventory/files.json#files[{index}]"
        if not isinstance(raw_entry, dict):
            _record(errors, "invalid_inventory_entry", "inventory entry must be an object", location)
            continue

        missing_fields = sorted(INVENTORY_ENTRY_FIELDS.difference(raw_entry))
        if missing_fields:
            _record(
                errors,
                "inventory_fields_missing",
                "inventory entry lacks fields: " + ", ".join(missing_fields),
                location,
            )
        classification = raw_entry.get("classification")
        if classification not in INVENTORY_CLASSIFICATIONS:
            _record(
                errors,
                "invalid_inventory_classification",
                "classification must use the documented enumeration",
                location,
            )

        source_value = raw_entry.get(
            "source_path",
            raw_entry.get("normalized_path", raw_entry.get("path")),
        )
        source_relative = _relative_reference(source_value)
        if source_relative is None:
            _record(
                errors,
                "invalid_source_path",
                "source path must be a safe relative path",
                location,
            )
            continue
        normalized_relative = _relative_reference(raw_entry.get("normalized_path"))
        if normalized_relative is None:
            _record(
                errors,
                "invalid_normalized_path",
                "normalized_path must be a safe relative path",
                location,
            )
        elif normalized_relative != source_relative:
            _record(
                errors,
                "normalized_path_mismatch",
                "normalized_path must equal the normalized source_path",
                location,
            )
        source_key = source_relative.casefold()
        if source_key in seen_sources:
            _record(errors, "duplicate_source_path", "source path is not unique", location)
        seen_sources.add(source_key)

        if not _inventory_included(raw_entry):
            continue
        language = _inventory_language(raw_entry, source_relative)
        if language is None:
            continue

        included_supported += 1
        source_file: Path | None = None
        if source_root is not None:
            source_file = _inside_source(source_root, source_relative)
            if source_file is None:
                _record(errors, "source_path_escape", "source path leaves source root", location)
            elif final and not source_file.is_file():
                _record(
                    errors,
                    "included_source_missing",
                    "included source file does not exist",
                    location,
                )
            elif final:
                recorded_sha = raw_entry.get("sha256")
                if not isinstance(recorded_sha, str) or not re.fullmatch(
                    r"[0-9a-fA-F]{64}",
                    recorded_sha,
                ):
                    _record(
                        errors,
                        "source_sha256_missing",
                        "included source requires a 64-character sha256",
                        location,
                    )
                else:
                    try:
                        actual_sha = _sha256(source_file)
                    except OSError as exc:
                        _record(
                            errors,
                            "source_hash_failed",
                            f"cannot hash source file: {exc}",
                            location,
                        )
                    else:
                        if actual_sha.lower() != recorded_sha.lower():
                            _record(
                                errors,
                                "source_sha256_mismatch",
                                "source file changed after inventory was frozen",
                                location,
                            )

                inventory_line_count = raw_entry.get("line_count")
                if (
                    isinstance(inventory_line_count, bool)
                    or not isinstance(inventory_line_count, int)
                    or inventory_line_count < 0
                ):
                    _record(
                        errors,
                        "inventory_line_count_invalid",
                        "included source requires a non-negative integer line_count",
                        location,
                    )
                else:
                    try:
                        actual_lines = _source_line_count(source_file)
                    except OSError as exc:
                        _record(
                            errors,
                            "source_read_failed",
                            f"cannot count source lines: {exc}",
                            location,
                        )
                    else:
                        if actual_lines != inventory_line_count:
                            _record(
                                errors,
                                "inventory_line_count_mismatch",
                                f"recorded {inventory_line_count} lines but source has {actual_lines}",
                                location,
                            )

                if annotation_mode == "full":
                    _validate_full_coverage(
                        source_relative=source_relative,
                        source_file=source_file,
                        entry=raw_entry,
                        manifest_coverage=manifest_coverage,
                        location=location,
                        errors=errors,
                    )

        doc_relative = _analysis_doc_reference(raw_entry)
        if doc_relative is None:
            target = errors if final else warnings
            _record(
                target,
                "analysis_doc_missing",
                "included supported file has no safe analysis document path",
                location,
            )
            continue
        doc_key = doc_relative.casefold()
        if doc_key in seen_docs:
            _record(
                errors,
                "duplicate_analysis_doc",
                "two included files map to the same analysis document",
                location,
            )
        seen_docs.add(doc_key)

        analysis_doc = _inside_workspace(workspace, doc_relative)
        if analysis_doc is None:
            _record(errors, "analysis_doc_escape", "analysis document leaves workspace", location)
        elif final and not analysis_doc.is_file():
            _record(
                errors,
                "analysis_doc_not_found",
                "analysis document does not exist",
                doc_relative,
            )
        elif not final and not analysis_doc.is_file():
            _record(
                warnings,
                "analysis_doc_pending",
                "analysis document has not been created yet",
                doc_relative,
            )
        if not doc_relative.startswith(f"syntax/{language}/") or not doc_relative.endswith(
            ".analysis.md"
        ):
            _record(
                warnings,
                "nonstandard_analysis_doc_path",
                f"expected syntax/{language}/...analysis.md",
                doc_relative,
            )

    details["included_supported_files"] = included_supported
    if not final and included_supported == 0 and inventory_entries:
        _record(
            warnings,
            "no_supported_files_included",
            "inventory currently includes no supported source files",
            "inventory/files.json",
        )

    selection_ids: list[str] = []
    malformed_selection: list[str] = []
    if selection is not None:
        for field in (
            "candidate_ids",
            "user_selected_ids",
            "director_nominated_ids",
            "selection_evidence",
        ):
            if not isinstance(selection.get(field), list):
                _record(
                    errors,
                    "invalid_selection_field",
                    f"{field} must be a list",
                    "logic/selection.json",
                )
        if not isinstance(selection.get("selection_mode"), str):
            _record(
                errors,
                "invalid_selection_field",
                "selection_mode must be a string",
                "logic/selection.json",
            )
        selection_ids, malformed_selection = _selection_file_ids(selection)
    state_ids: list[str] = []
    malformed_state: list[str] = []
    if state is not None:
        state_ids, malformed_state = _extract_ids(
            state.get("selected_chain_ids", state.get("selected_logic_chains"))
        )

    for malformed in malformed_selection:
        _record(
            errors,
            "invalid_selection_entry",
            f"selection entry has no LC id: {malformed}",
            "logic/selection.json",
        )
    for malformed in malformed_state:
        _record(
            errors,
            "invalid_selection_entry",
            f"state selection entry has no LC id: {malformed}",
            "state/run-state.json",
        )
    if selection_ids and state_ids and selection_ids != state_ids:
        _record(
            errors if final else warnings,
            "selection_state_mismatch",
            "logic selection and state selection differ",
            "logic/selection.json",
        )

    selected = selection_ids or state_ids
    selected = list(dict.fromkeys(selected))
    details["selected_logic_chains"] = selected
    if selection is not None:
        candidate_ids, malformed_candidates = _extract_ids(selection.get("candidate_ids"))
        for malformed in malformed_candidates:
            _record(
                errors,
                "invalid_candidate_entry",
                f"candidate entry has no LC id: {malformed}",
                "logic/selection.json",
            )
        invalid_candidates = [
            candidate for candidate in candidate_ids if not LC_ID_PATTERN.fullmatch(candidate)
        ]
        for candidate in invalid_candidates:
            _record(
                errors,
                "invalid_lc_id",
                f"invalid candidate logic-chain id {candidate!r}",
                "logic/selection.json",
            )
        if final:
            missing_candidates = sorted(set(selected).difference(candidate_ids))
            if missing_candidates:
                _record(
                    errors,
                    "selected_chain_not_candidate",
                    "selected chains are absent from candidate_ids: "
                    + ", ".join(missing_candidates),
                    "logic/selection.json",
                )
            if selected and not isinstance(selection.get("selected_at"), str):
                _record(
                    errors,
                    "selection_timestamp_missing",
                    "a non-empty final selection requires selected_at",
                    "logic/selection.json",
                )
    if selected and not any(LC_ID_PATTERN.fullmatch(value) for value in selected):
        _record(
            errors,
            "selection_has_no_valid_lc_id",
            "a non-empty selection must contain at least one LC-xxx id",
            "logic/selection.json",
        )
    for chain_id in selected:
        if not LC_ID_PATTERN.fullmatch(chain_id):
            _record(
                errors,
                "invalid_lc_id",
                f"invalid logic-chain id {chain_id!r}",
                "logic/selection.json",
            )

    summary_text = (
        _read_text(workspace / "SUMMARY.md", "SUMMARY.md", errors)
        if (workspace / "SUMMARY.md").is_file()
        else None
    )
    class_text = (
        _read_text(
            workspace / "diagrams" / "class-diagram.md",
            "diagrams/class-diagram.md",
            errors,
        )
        if (workspace / "diagrams" / "class-diagram.md").is_file()
        else None
    )

    if final and summary_text is not None:
        headings = _summary_headings(summary_text)
        if len(headings) != 4 or not all(
            _heading_matches(index, heading)
            for index, heading in enumerate(headings, start=1)
        ):
            _record(
                errors,
                "summary_heading_order",
                "SUMMARY must contain exactly the four ordered required sections",
                "SUMMARY.md",
            )
        if not _contains_mermaid(summary_text, "class"):
            _record(
                errors,
                "summary_class_diagram_missing",
                "SUMMARY class section must embed a Mermaid classDiagram",
                "SUMMARY.md",
            )
    if final and class_text is not None and not _contains_mermaid(class_text, "class"):
        _record(
            errors,
            "class_diagram_missing",
            "overall class diagram must contain a Mermaid classDiagram block",
            "diagrams/class-diagram.md",
        )

    if final:
        for chain_id in selected:
            if not LC_ID_PATTERN.fullmatch(chain_id):
                continue
            chain_root = workspace / "logic" / "chains" / chain_id
            chain_path = chain_root / "chain.md"
            flowchart_path = chain_root / "flowchart.md"
            sequence_path = chain_root / "sequence.md"
            for artifact, path in (
                ("chain", chain_path),
                ("flowchart", flowchart_path),
                ("sequence", sequence_path),
            ):
                if not path.is_file():
                    _record(
                        errors,
                        f"selected_{artifact}_missing",
                        f"{chain_id} is missing required {artifact} artifact",
                        path.relative_to(workspace).as_posix(),
                    )
            if flowchart_path.is_file():
                flow_text = _read_text(
                    flowchart_path,
                    flowchart_path.relative_to(workspace).as_posix(),
                    errors,
                )
                if flow_text is not None and not _contains_mermaid(flow_text, "flowchart"):
                    _record(
                        errors,
                        "flowchart_mermaid_missing",
                        f"{chain_id} flowchart lacks a Mermaid flowchart block",
                        flowchart_path.relative_to(workspace).as_posix(),
                    )
            if sequence_path.is_file():
                sequence_text = _read_text(
                    sequence_path,
                    sequence_path.relative_to(workspace).as_posix(),
                    errors,
                )
                if sequence_text is not None and not _contains_mermaid(sequence_text, "sequence"):
                    _record(
                        errors,
                        "sequence_mermaid_missing",
                        f"{chain_id} sequence lacks a Mermaid sequenceDiagram block",
                        sequence_path.relative_to(workspace).as_posix(),
                    )

    animation_requirements = (
        _animation_requirements(state, selected, errors) if state is not None else {}
    )
    details["required_animations"] = sorted(animation_requirements)
    required_animation_artifacts: list[str] = []
    if final:
        for chain_id, requirement in animation_requirements.items():
            explicit = requirement.get("path")
            fallback = requirement.get("fallback") is True
            dist_relative = f"logic/chains/{chain_id}/animation/dist/index.html"
            fallback_relative = f"logic/chains/{chain_id}/animation/index.html"
            if isinstance(explicit, str):
                relative = explicit
                if relative == fallback_relative and not fallback:
                    _record(
                        errors,
                        "animation_fallback_unmarked",
                        f"{chain_id} uses fallback animation without a fallback marker",
                        "state/run-state.json",
                    )
            elif (workspace / dist_relative).is_file():
                relative = dist_relative
            elif fallback:
                relative = fallback_relative
            else:
                relative = dist_relative
            required_animation_artifacts.append(relative)
            index_path = _inside_workspace(workspace, relative)
            if index_path is None:
                _record(
                    errors,
                    "animation_path_escape",
                    f"{chain_id} animation path leaves the workspace",
                    "state/run-state.json",
                )
            elif not index_path.is_file():
                _record(
                    errors,
                    "required_animation_missing",
                    f"{chain_id} requires an animation index",
                    relative,
                )
            else:
                _validate_animation_html(index_path, relative, errors)

        animation = state.get("animation") if state is not None else None
        global_required = isinstance(animation, dict) and (
            animation.get("required") is True or animation.get("policy") == "always"
        )
        if global_required and not selected:
            global_fallback = (
                animation.get("fallback") is True
                or str(animation.get("execution_mode", "")).lower() == "fallback"
                or str(animation.get("mode", "")).lower() == "fallback"
            )
            global_paths = list(
                (workspace / "logic" / "chains").glob("LC-*/animation/dist/index.html")
            )
            if not global_paths and global_fallback:
                global_paths = list(
                    (workspace / "logic" / "chains").glob("LC-*/animation/index.html")
                )
            if not global_paths:
                _record(
                    errors,
                    "required_animation_missing",
                    "animation is globally required but no animation index exists",
                    "logic/chains",
                )
            for global_path in global_paths:
                relative = global_path.relative_to(workspace).as_posix()
                required_animation_artifacts.append(relative)
                _validate_animation_html(global_path, relative, errors)
    details["required_animation_artifacts"] = sorted(
        dict.fromkeys(required_animation_artifacts)
    )

    artifact_suffixes = {".md", ".html", ".json"}
    placeholder_locations: list[str] = []
    for path in sorted(workspace.rglob("*"), key=lambda item: item.as_posix().casefold()):
        if (
            not path.is_file()
            or path.is_symlink()
            or path.suffix.lower() not in artifact_suffixes
        ):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            continue
        if PLACEHOLDER_PATTERN.search(text):
            placeholder_locations.append(path.relative_to(workspace).as_posix())

    if placeholder_locations:
        target = errors if final else warnings
        for relative in placeholder_locations:
            _record(
                target,
                "template_placeholder",
                "template placeholder remains",
                relative,
            )

    errors.sort(key=lambda item: (item.get("path", ""), item["code"], item["message"]))
    warnings.sort(key=lambda item: (item.get("path", ""), item["code"], item["message"]))
    return {
        "details": details,
        "errors": errors,
        "final": final,
        "valid": not errors,
        "warnings": warnings,
        "workspace": str(workspace),
    }


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate a multi-agent code-analysis workspace."
    )
    parser.add_argument("workspace")
    parser.add_argument(
        "--final",
        action="store_true",
        help="Apply completion gates in addition to structural validation.",
    )
    parser.add_argument(
        "--compact",
        action="store_true",
        help="Emit compact JSON.",
    )
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    args = _parser().parse_args(list(argv) if argv is not None else None)
    report = validate_analysis(args.workspace, final=args.final)
    if args.compact:
        print(json.dumps(report, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    return 0 if report["valid"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
