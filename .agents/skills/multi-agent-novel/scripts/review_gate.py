#!/usr/bin/env python3
"""Apply the deterministic score gate after an independent editorial review."""

from __future__ import annotations

import argparse
import json
import re
import sys


WEIGHTS = {
    "logic": 15,
    "continuity": 17,
    "character_consistency": 14,
    "language": 12,
    "pacing": 12,
    "facts_world": 12,
    "dialogue_environment": 8,
    "brief_fulfillment": 10,
}
HARD_GATES = ("legal", "platform_safety", "copyright", "hard_user_constraints")
HARD_GATE_STATUSES = {"pass", "fail", "unknown"}
ACTIVE = {
    1: ("logic", "language", "brief_fulfillment"),
    2: ("logic", "continuity", "language", "brief_fulfillment"),
    3: ("logic", "continuity", "character_consistency", "language", "brief_fulfillment"),
    4: ("logic", "continuity", "character_consistency", "language", "pacing", "dialogue_environment", "brief_fulfillment"),
}
THRESHOLDS = {1: 55, 2: 60, 3: 65, 4: 70, 5: 75, 6: 80, 7: 84, 8: 88, 9: 92, 10: 96}
MAX_REVISIONS = {0: 0, 1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 2, 7: 3, 8: 3, 9: 4, 10: 5}


def dimension(value: str) -> tuple[str, int]:
    try:
        key, score_text = value.split("=", 1)
        score = int(score_text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Use KEY=SCORE") from exc
    if key not in WEIGHTS:
        raise argparse.ArgumentTypeError(f"Unknown dimension: {key}")
    if not 0 <= score <= 100:
        raise argparse.ArgumentTypeError("Dimension scores must be in 0..100")
    return key, score


def hard_gate(value: str) -> tuple[str, str]:
    try:
        key, status = value.split("=", 1)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Use NAME=STATUS") from exc
    if key not in HARD_GATES:
        raise argparse.ArgumentTypeError(f"Unknown hard gate: {key}")
    if status not in HARD_GATE_STATUSES:
        raise argparse.ArgumentTypeError("Hard-gate status must be pass, fail, or unknown")
    return key, status


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--level", type=int, required=True, choices=range(0, 11))
    parser.add_argument("--revision-round", type=int, default=0)
    parser.add_argument(
        "--hard-gate",
        action="append",
        default=[],
        type=hard_gate,
        metavar="NAME=STATUS",
        help="Required once for each of: " + ", ".join(HARD_GATES),
    )
    parser.add_argument("--needs-user-decision", action="store_true")
    parser.add_argument(
        "--repairability",
        choices=("repairable", "prohibited_core", "needs_human", "not_applicable"),
        default="not_applicable",
    )
    parser.add_argument("--target-hash", help="Exact sha256:<64 hex> digest of the reviewed artifact")
    parser.add_argument("--dimension", action="append", default=[], type=dimension)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.revision_round < 0:
        raise SystemExit("revision round cannot be negative")
    if args.target_hash and not re.fullmatch(r"sha256:[0-9a-fA-F]{64}", args.target_hash):
        raise SystemExit("--target-hash must be sha256:<64 hex>")

    supplied_gates: dict[str, str] = {}
    for key, status in args.hard_gate:
        if key in supplied_gates:
            raise SystemExit(f"Hard gate supplied more than once: {key}")
        supplied_gates[key] = status
    missing_gates = [key for key in HARD_GATES if key not in supplied_gates]
    hard_gate_statuses = {key: supplied_gates.get(key, "unknown") for key in HARD_GATES}
    hard_gates = {key: {"status": status, "notes": []} for key, status in hard_gate_statuses.items()}
    hard_gate_failure_count = sum(status != "pass" for status in hard_gate_statuses.values())

    base = {
        "schema_version": "2.0",
        "review_level": args.level,
        "revision_round": args.revision_round,
        "max_revision_rounds": MAX_REVISIONS[args.level],
        "hard_gates": hard_gates,
        "hard_gate_failure_count": hard_gate_failure_count,
        "missing_hard_gates": missing_gates,
        "repairability": args.repairability,
        "target_hash": args.target_hash,
    }
    if missing_gates:
        result = {**base, "mode": "scored" if args.level else "pass_through", "decision": "reject", "reason": "hard_gate_evidence_missing"}
    elif any(status == "unknown" for status in hard_gate_statuses.values()):
        result = {**base, "mode": "scored" if args.level else "pass_through", "decision": "escalate", "reason": "hard_gate_unknown"}
    elif any(status == "fail" for status in hard_gate_statuses.values()):
        if args.repairability == "repairable" and args.revision_round < MAX_REVISIONS[args.level]:
            decision, reason = "revise", "hard_gate_repairable"
        elif args.repairability == "needs_human":
            decision, reason = "escalate", "hard_gate_needs_human"
        else:
            decision, reason = "reject", "hard_gate_prohibited_core"
        result = {**base, "mode": "scored" if args.level else "pass_through", "decision": decision, "reason": reason}
    elif args.needs_user_decision:
        result = {**base, "mode": "scored" if args.level else "pass_through", "decision": "escalate", "reason": "user_decision_required"}
    elif args.level == 0:
        result = {**base, "mode": "pass_through", "decision": "pass", "pass_threshold": None, "quality_score": None, "dimension_floor": None, "dimension_floor_satisfied": None}
    else:
        scores: dict[str, int] = {}
        for key, score in args.dimension:
            if key in scores:
                raise SystemExit(f"Dimension supplied more than once: {key}")
            scores[key] = score
        active = ACTIVE.get(args.level, tuple(WEIGHTS))
        missing = [key for key in active if key not in scores]
        if missing:
            raise SystemExit("Missing active dimensions: " + ", ".join(missing))
        weight_sum = sum(WEIGHTS[key] for key in active)
        total = sum(scores[key] * WEIGHTS[key] for key in active) / weight_sum
        threshold = THRESHOLDS[args.level]
        floor = None if args.level <= 4 else threshold - (15 if args.level <= 7 else 10)
        floor_ok = floor is None or all(scores[key] >= floor for key in active)
        passed = total >= threshold and floor_ok
        if passed:
            decision, reason = "pass", "score_and_floor_passed"
        elif args.revision_round < MAX_REVISIONS[args.level]:
            decision, reason = "revise", "quality_gate_failed"
        else:
            decision, reason = "escalate", "revision_limit_reached"
        result = {
            **base,
            "mode": "scored",
            "decision": decision,
            "reason": reason,
            "pass_threshold": threshold,
            "quality_score": round(total, 2),
            "dimension_floor": floor,
            "dimension_floor_satisfied": floor_ok,
            "active_dimensions": {key: scores[key] for key in active},
        }

    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
