#!/usr/bin/env python3
"""Resolve a relative model level against a small ordered model ladder."""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass


EXIT_USAGE = 2
EXIT_LADDER = 10
EXIT_BASE = 11
EXIT_REQUESTED = 12


@dataclass(frozen=True)
class ResolutionError(Exception):
    code: str
    message: str
    exit_code: int


class ClearArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        self.print_usage(sys.stderr)
        print(f"ERROR E_USAGE: {message}", file=sys.stderr)
        raise SystemExit(EXIT_USAGE)


def build_parser() -> argparse.ArgumentParser:
    parser = ClearArgumentParser(
        description=(
            "Select a model by moving requested levels upward from base in an "
            "ordered ladder of one to three models. Requested levels above 2 "
            "are capped at 2."
        )
    )
    parser.add_argument(
        "--ladder",
        nargs="+",
        required=True,
        metavar="MODEL",
        help="Ordered models from lowest to highest; one to three unique names.",
    )
    parser.add_argument("--base", required=True, help="Base model present in the ladder.")
    parser.add_argument(
        "--requested",
        "--requested-level",
        dest="requested",
        required=True,
        help="Non-negative relative level. Values of 3 or greater are capped at 2.",
    )
    parser.add_argument(
        "--format",
        choices=("json", "text"),
        default="json",
        help="Output a JSON object or stable key=value text lines.",
    )
    return parser


def resolve(ladder_values: list[str], base_value: str, requested_value: str) -> dict[str, object]:
    ladder = [value.strip() for value in ladder_values]
    if not 1 <= len(ladder) <= 3:
        raise ResolutionError(
            "E_LADDER_SIZE",
            f"ladder must contain one to three models; received {len(ladder)}",
            EXIT_LADDER,
        )
    if any(not value for value in ladder):
        raise ResolutionError(
            "E_LADDER_EMPTY_MODEL",
            "ladder model names must not be empty",
            EXIT_LADDER,
        )
    if len(set(ladder)) != len(ladder):
        raise ResolutionError(
            "E_LADDER_DUPLICATE",
            "ladder model names must be unique",
            EXIT_LADDER,
        )

    base = base_value.strip()
    if base not in ladder:
        raise ResolutionError(
            "E_BASE_NOT_IN_LADDER",
            f"base model {base_value!r} is not present in ladder",
            EXIT_BASE,
        )
    if base != ladder[0]:
        raise ResolutionError(
            "E_BASE_NOT_LADDER_START",
            "base model must be the first (lowest) entry in the ordered ladder",
            EXIT_BASE,
        )

    try:
        requested = int(requested_value, 10)
    except ValueError as exc:
        raise ResolutionError(
            "E_REQUESTED_NOT_INTEGER",
            f"requested level must be an integer; received {requested_value!r}",
            EXIT_REQUESTED,
        ) from exc
    if requested < 0:
        raise ResolutionError(
            "E_REQUESTED_NEGATIVE",
            f"requested level must be non-negative; received {requested}",
            EXIT_REQUESTED,
        )

    effective = min(requested, 2)
    base_index = ladder.index(base)
    selected_index = min(base_index + effective, len(ladder) - 1)
    reasons: list[str] = []
    if requested != effective:
        reasons.append("SATURATED_TO_TOP")
    if selected_index < base_index + effective:
        reasons.append("TOP_REACHED")

    return {
        "ok": True,
        "ladder": ladder,
        "base_model": base,
        "base_index": base_index,
        "requested_level": requested,
        "effective_level": effective,
        "selected_index": selected_index,
        "selected_model": ladder[selected_index],
        "clamped": bool(reasons),
        "reasons": reasons,
    }


def emit_success(payload: dict[str, object], output_format: str) -> None:
    if output_format == "json":
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return
    ordered_keys = (
        "selected_model",
        "selected_index",
        "base_model",
        "base_index",
        "requested_level",
        "effective_level",
        "clamped",
    )
    for key in ordered_keys:
        value = payload[key]
        if isinstance(value, bool):
            value = str(value).lower()
        print(f"{key}={value}")
    reasons = payload["reasons"]
    print(f"reasons={','.join(reasons) if isinstance(reasons, list) else reasons}")


def emit_error(error: ResolutionError, output_format: str) -> None:
    if output_format == "json":
        payload = {
            "ok": False,
            "error": {"code": error.code, "message": error.message},
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2), file=sys.stderr)
        return
    print(f"ERROR {error.code}: {error.message}", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        payload = resolve(args.ladder, args.base, args.requested)
    except ResolutionError as error:
        emit_error(error, args.format)
        return error.exit_code
    emit_success(payload, args.format)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
