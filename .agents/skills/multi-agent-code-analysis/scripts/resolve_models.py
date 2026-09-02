#!/usr/bin/env python3
"""Resolve role model assignments from a user-selected base model.

The module deliberately has no third-party dependencies so it can be imported by
the other helpers in this skill as well as used directly from the command line.
All role offsets are relative to the *original* base model; they are never
chained from another role's resolved model.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Iterable, Mapping, Sequence
from typing import Any


DEFAULT_MODEL_LADDER: tuple[str, ...] = (
    "gpt-5.3-codex-spark",
    "gpt-5.6-luna",
    "gpt-5.6-terra",
    "gpt-5.6-sol",
)

MIN_LEVEL = 0
MAX_LEVEL = 3

# Insertion order is part of the public, deterministic output format.
ROLE_LEVELS: dict[str, int] = {
    "code_analysis_director": 1,
    "cpp_syntax_analyst": 2,
    "python_syntax_analyst": 2,
    "csharp_syntax_analyst": 2,
    "typescript_syntax_analyst": 2,
    "go_syntax_analyst": 2,
    "logic_analyst": 3,
    "class_diagram_renderer": 0,
    "flowchart_renderer": 0,
    "sequence_diagram_renderer": 0,
    "html_animation_director": 1,
    "html_animation_2d_executor": 1,
    "html_animation_3d_executor": 2,
}


class ModelResolutionError(ValueError):
    """Raised when a ladder, base model, or model level is invalid."""


def validate_ladder(ladder: Sequence[str] | None = None) -> tuple[str, ...]:
    """Return a normalized ladder or raise :class:`ModelResolutionError`.

    A custom ladder may contain any positive number of entries. A shorter
    ladder simply causes more requested offsets to cap at its top entry.
    """

    raw = DEFAULT_MODEL_LADDER if ladder is None else tuple(ladder)
    if not raw:
        raise ModelResolutionError("model ladder must contain at least one model")

    normalized: list[str] = []
    for index, model in enumerate(raw):
        if not isinstance(model, str) or not model.strip():
            raise ModelResolutionError(
                f"model ladder entry {index} must be a non-empty string"
            )
        value = model.strip()
        if value in normalized:
            raise ModelResolutionError(
                f"model ladder contains duplicate entry: {value!r}"
            )
        normalized.append(value)
    return tuple(normalized)


def validate_level(level: int) -> int:
    """Validate and return a quantized role level in the inclusive range 0..3."""

    # bool is an int subclass but accepting it here makes configuration mistakes
    # unnecessarily hard to spot.
    if isinstance(level, bool) or not isinstance(level, int):
        raise ModelResolutionError("model level must be an integer from 0 through 3")
    if not MIN_LEVEL <= level <= MAX_LEVEL:
        raise ModelResolutionError(
            f"model level {level!r} is outside the inclusive range 0..3"
        )
    return level


def resolve_level(
    base_model: str,
    level: int,
    ladder: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Resolve one relative level and include whether the request was capped."""

    models = validate_ladder(ladder)
    requested_level = validate_level(level)
    if not isinstance(base_model, str) or base_model not in models:
        raise ModelResolutionError(
            f"base model {base_model!r} is not present in the ordered model ladder"
        )

    base_index = models.index(base_model)
    requested_index = base_index + requested_level
    resolved_index = min(requested_index, len(models) - 1)
    return {
        "capped": requested_index > resolved_index,
        "level": requested_level,
        "model": models[resolved_index],
        "requested_index": requested_index,
        "resolved_index": resolved_index,
    }


def resolve_models(
    base_model: str,
    ladder: Sequence[str] | None = None,
    role_levels: Mapping[str, int] | None = None,
) -> dict[str, Any]:
    """Resolve all standard levels and role assignments.

    ``role_levels`` is primarily useful to callers testing or extending the
    helper. Every supplied value is still restricted to levels 0..3.
    """

    models = validate_ladder(ladder)
    if not isinstance(base_model, str) or base_model not in models:
        raise ModelResolutionError(
            f"base model {base_model!r} is not present in the ordered model ladder"
        )

    levels = {
        str(level): resolve_level(base_model, level, models)
        for level in range(MIN_LEVEL, MAX_LEVEL + 1)
    }

    assignments = ROLE_LEVELS if role_levels is None else role_levels
    roles: dict[str, dict[str, Any]] = {}
    for role, level in assignments.items():
        if not isinstance(role, str) or not role.strip():
            raise ModelResolutionError("role names must be non-empty strings")
        roles[role] = resolve_level(base_model, validate_level(level), models)

    return {
        "base_index": models.index(base_model),
        "base_model": base_model,
        "ladder": list(models),
        "levels": levels,
        "roles": roles,
    }


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Resolve multi-agent role models relative to a base model."
    )
    parser.add_argument(
        "--base-model",
        required=True,
        help="User-selected base model; it must appear in the ordered ladder.",
    )
    parser.add_argument(
        "--model-ladder",
        nargs="+",
        metavar="MODEL",
        help="Lowest-to-highest custom model ladder (defaults to the built-in ladder).",
    )
    parser.add_argument(
        "--level",
        action="append",
        type=int,
        dest="requested_levels",
        help="Also validate a requested level (repeatable); output remains the full map.",
    )
    parser.add_argument(
        "--compact",
        action="store_true",
        help="Emit compact JSON instead of indented JSON.",
    )
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    args = _parser().parse_args(list(argv) if argv is not None else None)
    try:
        if args.requested_levels:
            for level in args.requested_levels:
                validate_level(level)
        result = resolve_models(args.base_model, args.model_ladder)
    except ModelResolutionError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if args.requested_levels:
        result["requested_levels"] = {
            str(level): resolve_level(args.base_model, level, args.model_ladder)
            for level in args.requested_levels
        }

    if args.compact:
        print(json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
