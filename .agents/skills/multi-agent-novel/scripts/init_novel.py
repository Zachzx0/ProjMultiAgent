#!/usr/bin/env python3
"""Create an idempotent long-form novel workspace from the bundled templates."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path


from novel_exchange import initialize as initialize_exchange, workspace as check_workspace

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
REVISION_LIMITS = {0: 0, 1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 2, 7: 3, 8: 3, 9: 4, 10: 5}
FILE_MAP = {
    "project.yaml": "project.yaml",
    "requirements.md": "requirements.md",
    "outline.md": "outline/outline.md",
    "story-ledger.md": "outline/story-ledger.md",
    "continuity-ledger.md": "canon/continuity-ledger.md",
    "world.md": "canon/world.md",
    "timeline.md": "canon/timeline.md",
    "packet-core.yaml": "packets/_templates/core.yaml",
    "packet-beats.yaml": "packets/_templates/beats.yaml",
    "writer-output.md": "work/_templates/writer-output.md",
    "integration-manifest.md": "work/_templates/integration-manifest.md",
    "chapter.md": "chapters/_template.md",
    "review-report.md": "reviews/_template.md",
    "continuity-report.md": "continuity/_template.md",
    "state.yaml": "state/run-state.yaml",
    "sources.yaml": "research/sources.yaml",
    "research-proposal.yaml": "research/proposals/_template.yaml",
    "final-manifest.yaml": "final/_manifest-template.yaml",
}
OPTIONAL_FILE_MAP = {
    "checkpoint.yaml": "state/checkpoints/_template.yaml",
}
GUIDE_ROLES = ("outline", "character", "dialogue", "environment", "review", "director")


def default_novels_root() -> Path:
    start = Path.cwd().resolve()
    for candidate in (start, *start.parents):
        if (candidate / ".agents" / "skills" / "multi-agent-novel").is_dir():
            return candidate / "novels"
    return start / "novels"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slug", required=True, help="ASCII project slug, for example silent-harbor")
    parser.add_argument("--title", required=True, help="User-facing novel title")
    parser.add_argument("--root", type=Path, default=default_novels_root(), help="Parent directory for novel workspaces")
    parser.add_argument("--review-level", type=int, default=6, choices=range(0, 11))
    parser.add_argument("--mode", choices=("interactive", "autopilot"), default="interactive")
    parser.add_argument("--planned-volumes", type=int, default=1)
    parser.add_argument("--planned-chapters", type=int, default=30)
    parser.add_argument("--planning-mode", choices=("auto", "full_book", "rolling_wave"), default="auto")
    parser.add_argument("--planning-horizon", type=int, default=3)
    parser.add_argument("--if-exists", choices=("resume", "error"), default="resume")
    return parser.parse_args()


def ensure_within(parent: Path, child: Path) -> None:
    parent_text = os.path.normcase(str(parent.resolve()))
    child_text = os.path.normcase(str(child.resolve()))
    if os.path.commonpath((parent_text, child_text)) != parent_text:
        raise ValueError("Target must remain inside --root")


def render_text(source: Path, target: Path, values: dict[str, str]) -> None:
    text = source.read_text(encoding="utf-8")
    for token, value in values.items():
        text = text.replace(token, value)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8", newline="\n")


def main() -> int:
    args = parse_args()
    if not SLUG_RE.fullmatch(args.slug):
        raise SystemExit("--slug must use lowercase ASCII letters, digits, and internal hyphens (max 64 chars)")
    if args.planned_volumes < 1 or args.planned_chapters < 1 or args.planning_horizon < 1:
        raise SystemExit("planned volume and chapter counts must be positive integers")

    root = Path(args.root).expanduser().resolve()
    target = (root / args.slug).resolve()
    ensure_within(root, target)

    if target.exists():
        try:
            check_workspace(target)
        except (OSError, ValueError) as exc:
            raise SystemExit(f"Existing workspace incomplete or incompatible: {exc}")
        required_existing = [target / relative for relative in FILE_MAP.values()]
        required_existing.extend(target / "guides" / role / "guide.md" for role in GUIDE_ROLES)
        if args.if_exists == "resume" and all(path.is_file() for path in required_existing):
            print(json.dumps({"status": "existing", "workspace": str(target), "structure_check": "pass"}, ensure_ascii=False))
            return 0
        if args.if_exists == "resume":
            missing = [str(path.relative_to(target)) for path in required_existing if not path.is_file()]
            raise SystemExit("Existing workspace is incomplete; inspect or migrate it instead of resuming: " + ", ".join(missing))
        raise SystemExit(f"Target already exists and is not resumable: {target}")

    template = Path(__file__).resolve().parents[1] / "assets" / "novel-template"
    missing = [name for name in (*FILE_MAP.keys(), *OPTIONAL_FILE_MAP.keys(), "guide.md") if not (template / name).is_file()]
    if missing:
        raise SystemExit("Template is incomplete: " + ", ".join(missing))

    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    run_id = f"RUN-{dt.datetime.now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:8]}"
    planning_mode = args.planning_mode
    if planning_mode == "auto":
        planning_mode = "rolling_wave" if args.planned_chapters > 24 else "full_book"
    values = {
        "{{slug}}": args.slug,
        "{{书名}}": args.title,
        "{{review-level}}": str(args.review_level),
        "{{max-revision-rounds}}": str(REVISION_LIMITS[args.review_level]),
        "{{workflow-mode}}": args.mode,
        "{{planned-volumes}}": str(args.planned_volumes),
        "{{planned-chapters}}": str(args.planned_chapters),
        "{{planning-mode}}": planning_mode,
        "{{planning-horizon}}": str(args.planning_horizon),
        "{{user-approval-status}}": "pending" if args.mode == "interactive" else "not_required",
        "{{ISO-8601}}": now,
        "{{id}}": run_id.removeprefix("RUN-"),
        "{{run-id}}": run_id,
    }

    root.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{args.slug}.init-", dir=root)).resolve()
    ensure_within(root, staging)
    try:
        for source_name, relative_target in FILE_MAP.items():
            render_text(template / source_name, staging / relative_target, values)
        for source_name, relative_target in OPTIONAL_FILE_MAP.items():
            render_text(template / source_name, staging / relative_target, values)
        for role in GUIDE_ROLES:
            role_values = dict(values)
            role_values["{{role}}"] = role
            render_text(template / "guide.md", staging / "guides" / role / "guide.md", role_values)
        (staging / "state" / "events.jsonl").write_text("", encoding="utf-8")
        for relative in ("canon/characters", "research/notes", "research/proposals", "learning", "state/checkpoints", "final"):
            (staging / relative).mkdir(parents=True, exist_ok=True)
        initialize_exchange(staging, run_id)
        missing_created = [relative for relative in FILE_MAP.values() if not (staging / relative).is_file()]
        if missing_created:
            raise RuntimeError("Staging validation failed: " + ", ".join(missing_created))
        if target.exists():
            raise FileExistsError(f"Target appeared during initialization: {target}")
        staging.replace(target)
    except Exception:
        if staging.exists():
            shutil.rmtree(staging)
        raise

    print(
        json.dumps(
            {
                "status": "created",
                "workspace": str(target),
                "review_level": args.review_level,
                "mode": args.mode,
                "planned_volumes": args.planned_volumes,
                "planned_chapters": args.planned_chapters,
                "planning_mode": planning_mode,
                "planning_horizon": args.planning_horizon,
                "schema_version": 3,
                "initialization": "atomic_staging_rename",
                "next_action": "clarify_requirements",
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
