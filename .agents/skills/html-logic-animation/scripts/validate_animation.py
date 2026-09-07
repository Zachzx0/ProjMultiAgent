#!/usr/bin/env python3
"""Perform structural and basic static checks for an animation workspace."""

from __future__ import annotations

from animation_exchange import workspace as check_workspace, validate_exchange, validate_traceability, inside

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path


DISCLAIMER = (
    "Static validation checks workspace shape, recognizable Lesson fields, and final-file packaging. "
    "It does not replace mathematical/algorithmic semantic review or browser-based visual validation."
)

REQUIRED_DIRECTORIES = (
    "sources",
    "logic",
    "logic/chains",
    "storyboard",
    "lessons",
    "app",
    "validation",
    "validation/scenes",
    "validation/integration",
    "dist",
)
REQUIRED_FILES = (
    "request.md",
    "run-manifest.yaml",
    "decisions.md",
    "sources/manifest.md",
    "logic/terminology.md",
    "logic/candidates.md",
    "logic/selection.yaml",
    "storyboard/scene-plan.md",
    "lessons/index.md",
    "app/package.json",
    "app/animation.config.json",
    "app/index.html",
    "app/src/main.ts",
    "app/src/lessons.ts",
    "validation/summary.md",
    "run-report.md",
)
CANVAS_KINDS = {"point", "line", "polyline", "polygon", "circle", "rect", "text", "grid", "arrow"}
THREE_KINDS = {"box", "sphere", "line", "plane", "grid", "arrow"}
ALL_KINDS = CANVAS_KINDS | THREE_KINDS


@dataclass(frozen=True)
class Issue:
    severity: str
    code: str
    message: str
    path: str | None = None


class Validation:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.issues: list[Issue] = []
        self.lesson_files = 0
        self.renderer_declarations = 0
        self.renderer_kinds: set[str] = set()
        self.exported_lessons_empty = False

    def issue(self, severity: str, code: str, message: str, path: Path | None = None) -> None:
        display_path: str | None = None
        if path is not None:
            try:
                display_path = path.relative_to(self.root).as_posix()
            except ValueError:
                display_path = str(path)
        self.issues.append(Issue(severity, code, message, display_path))

    def error(self, code: str, message: str, path: Path | None = None) -> None:
        self.issue("error", code, message, path)

    def warning(self, code: str, message: str, path: Path | None = None) -> None:
        self.issue("warning", code, message, path)

    @property
    def errors(self) -> list[Issue]:
        return [issue for issue in self.issues if issue.severity == "error"]

    @property
    def warnings(self) -> list[Issue]:
        return [issue for issue in self.issues if issue.severity == "warning"]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate an initialized HTML logic-animation workspace."
    )
    parser.add_argument("workspace", type=Path, help="Path to animations/<slug>.")
    parser.add_argument(
        "--require-final",
        action="store_true",
        help="Require <workspace>/dist to contain only a self-contained index.html.",
    )
    parser.add_argument(
        "--report",
        type=Path,
        help="Report destination; defaults to <workspace>/validation/static-report.json.",
    )
    parser.add_argument("--format", choices=("text", "json"), default="text")
    return parser


def read_json(validation: Validation, path: Path, code: str) -> object | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        validation.error(code, f"could not parse JSON: {exc}", path)
        return None


def check_structure(validation: Validation) -> None:
    root = validation.root
    for relative in REQUIRED_DIRECTORIES:
        path = root / relative
        if not path.is_dir():
            validation.error("E_STRUCTURE_DIRECTORY", f"required directory is missing: {relative}", path)
    for relative in REQUIRED_FILES:
        path = root / relative
        if not path.is_file():
            validation.error("E_STRUCTURE_FILE", f"required file is missing: {relative}", path)

    for relative, code in (
        ("app/package.json", "E_PROJECT_PACKAGE_JSON"),
        ("app/animation.config.json", "E_ANIMATION_CONFIG_JSON"),
        ("workspace.json", "E_WORKSPACE_JSON"),
        ("library-snapshot.json", "E_LIBRARY_SNAPSHOT_JSON"),
    ):
        path = root / relative
        if path.is_file():
            value = read_json(validation, path, code)
            if value is not None and not isinstance(value, dict):
                validation.error(code, "expected a JSON object", path)

    workspace_path = root / "workspace.json"
    if workspace_path.is_file():
        workspace = read_json(validation, workspace_path, "E_WORKSPACE_JSON")
        if isinstance(workspace, dict) and workspace.get("project") != "app":
            validation.error(
                "E_WORKSPACE_PROJECT",
                "workspace project must be 'app'",
                workspace_path,
            )

    config_path = root / "app" / "animation.config.json"
    if config_path.is_file():
        config = read_json(validation, config_path, "E_ANIMATION_CONFIG_JSON")
        if isinstance(config, dict):
            out_dir = config.get("outDir")
            if not isinstance(out_dir, str) or out_dir.replace("\\", "/") != "../dist":
                validation.error(
                    "E_ANIMATION_OUT_DIR",
                    "initialized app outDir must be '../dist'",
                    config_path,
                )


def check_lesson_source(validation: Validation) -> None:
    source_root = validation.root / "app" / "src"
    if not source_root.is_dir():
        return
    source_files = sorted(path for path in source_root.rglob("*.ts") if path.is_file())
    if not source_files:
        validation.error("E_SOURCE_EMPTY", "app/src contains no TypeScript files", source_root)
        return

    total_renderers = 0
    empty_lesson_array = False
    for path in source_files:
        try:
            source = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as exc:
            validation.error("E_SOURCE_READ", f"could not read TypeScript source: {exc}", path)
            continue

        if re.search(r"\blessons\s*:\s*Lesson\s*\[\s*\]\s*=\s*\[\s*\]", source):
            empty_lesson_array = True
            validation.exported_lessons_empty = True

        renderer_matches = list(
            re.finditer(r"\brenderer\s*:\s*(['\"])([^'\"]+)\1", source)
        )
        if not renderer_matches:
            continue
        validation.lesson_files += 1
        total_renderers += len(renderer_matches)
        renderer_values = {match.group(2) for match in renderer_matches}
        for renderer in sorted(renderer_values):
            if renderer not in {"canvas2d", "three"}:
                validation.error(
                    "E_LESSON_RENDERER",
                    f"renderer must be 'canvas2d' or 'three'; found {renderer!r}",
                    path,
                )

        if not re.search(r"\bframes\s*:", source):
            validation.error(
                "E_LESSON_FRAMES_MISSING",
                "source declares a Lesson renderer but no frames field",
                path,
            )
        elif re.search(r"\bframes\s*:\s*\[\s*\]", source):
            validation.warning("W_LESSON_FRAMES_EMPTY", "Lesson frames array is empty", path)
        else:
            for required in ("id", "title", "narration", "actions"):
                if not re.search(rf"\b{required}\s*:", source):
                    validation.warning(
                        "W_FRAME_FIELD_UNRECOGNIZED",
                        f"could not recognize frame field {required!r} in this source",
                        path,
                    )

        for match in re.finditer(r"\bduration\s*:\s*(-?\d+(?:\.\d+)?)", source):
            if float(match.group(1)) <= 0:
                validation.error("E_FRAME_DURATION", "literal frame duration must be positive", path)

        for match in re.finditer(r"\bcodeLines\s*:\s*\[([^\]]*)\]", source, re.DOTALL):
            values = [int(value) for value in re.findall(r"-?\d+", match.group(1))]
            if any(value <= 0 for value in values):
                validation.error("E_CODE_LINE", "literal codeLines values must be 1-based positive integers", path)

        kind_values = {
            match.group(2)
            for match in re.finditer(r"\bkind\s*:\s*(['\"])([^'\"]+)\1", source)
        }
        for kind in sorted(kind_values - ALL_KINDS):
            validation.error("E_NODE_KIND", f"unsupported visual node kind {kind!r}", path)
        valid_renderers = renderer_values & {"canvas2d", "three"}
        validation.renderer_kinds.update(valid_renderers)
        if len(valid_renderers) == 1:
            renderer = next(iter(valid_renderers))
            allowed = CANVAS_KINDS if renderer == "canvas2d" else THREE_KINDS
            for kind in sorted(kind_values - allowed):
                validation.error(
                    "E_RENDERER_KIND_MISMATCH",
                    f"{renderer} Lesson contains incompatible node kind {kind!r}",
                    path,
                )

        if re.search(r"\bpatch\s*:\s*\{[^{}]*\b(?:id|kind)\s*:", source, re.DOTALL):
            validation.error(
                "E_PATCH_IDENTITY",
                "update patch must not mutate node id or kind",
                path,
            )

    validation.renderer_declarations = total_renderers
    if total_renderers == 0:
        message = "lessons array is empty; starter builds, but no animation Lesson is defined"
        validation.warning("W_NO_LESSON_DEFINITIONS", message, source_root / "lessons.ts")
    elif empty_lesson_array:
        validation.warning(
            "W_EXPORTED_LESSONS_EMPTY",
            "the exported lessons array is still an empty literal despite Lesson definitions elsewhere",
            source_root / "lessons.ts",
        )


def non_inline_asset_reference(reference: str) -> bool:
    value = reference.strip()
    return not (
        value.startswith("data:")
        or value.startswith("blob:")
        or value.startswith("#")
    )


def check_final(validation: Validation) -> None:
    dist = validation.root / "dist"
    index = dist / "index.html"
    if not dist.is_dir():
        validation.error("E_FINAL_DIST_MISSING", "workspace dist does not exist", dist)
        return
    if not index.is_file():
        validation.error("E_FINAL_HTML_MISSING", "workspace dist/index.html does not exist", index)
        return

    files = sorted(path.relative_to(dist).as_posix() for path in dist.rglob("*") if path.is_file())
    if files != ["index.html"]:
        validation.error(
            "E_FINAL_NOT_SINGLE_FILE",
            "physical single-HTML output requires dist to contain only index.html; found: " + ", ".join(files),
            dist,
        )

    try:
        document = index.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        validation.error("E_FINAL_HTML_READ", f"could not read final HTML: {exc}", index)
        return

    if re.search(r"<script\b[^>]*\bsrc\s*=", document, re.IGNORECASE):
        validation.error("E_FINAL_SCRIPT_SRC", "final HTML contains a script src reference", index)
    if re.search(
        r"<link\b[^>]*\brel\s*=\s*['\"](?:stylesheet|modulepreload|preload)['\"][^>]*>",
        document,
        re.IGNORECASE,
    ):
        validation.error("E_FINAL_LINK_ASSET", "final HTML contains an external build link", index)

    for match in re.finditer(
        r"<(?:img|audio|video|source)\b[^>]*\bsrc\s*=\s*(['\"])([^'\"]+)\1",
        document,
        re.IGNORECASE,
    ):
        if non_inline_asset_reference(match.group(2)):
            validation.error(
                "E_FINAL_MEDIA_ASSET",
                f"final HTML references a non-inlined media asset: {match.group(2)}",
                index,
            )

    style_blocks = "\n".join(
        match.group(1)
        for match in re.finditer(r"<style\b[^>]*>(.*?)</style>", document, re.IGNORECASE | re.DOTALL)
    )
    if re.search(r"@import\s+(?:url\()?\s*['\"]?(?:https?:)?//", style_blocks, re.IGNORECASE):
        validation.error("E_FINAL_CSS_IMPORT", "inlined CSS still imports an external stylesheet", index)
    for match in re.finditer(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)", style_blocks, re.IGNORECASE):
        if non_inline_asset_reference(match.group(2)):
            validation.error(
                "E_FINAL_CSS_ASSET",
                f"inlined CSS references a non-inlined asset: {match.group(2)}",
                index,
            )


def requested_dimension(validation: Validation) -> tuple[str | None, Path]:
    workspace_path = validation.root / "workspace.json"
    if workspace_path.is_file():
        workspace = read_json(validation, workspace_path, "E_WORKSPACE_JSON")
        if isinstance(workspace, dict):
            dimension = workspace.get("dimension")
            if dimension in {"2d", "3d", "both"}:
                return str(dimension), workspace_path
            validation.error(
                "E_REQUEST_DIMENSION",
                f"workspace dimension must be '2d', '3d', or 'both'; found {dimension!r}",
                workspace_path,
            )
            return None, workspace_path

    manifest_path = validation.root / "run-manifest.yaml"
    try:
        manifest = manifest_path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        validation.error(
            "E_RUN_MANIFEST_READ",
            f"could not read run manifest for render modes: {exc}",
            manifest_path,
        )
        return None, manifest_path

    block = re.search(
        r"(?ms)^render_modes:\s*\n((?:[ \t]+-[^\n]*(?:\n|$))*)",
        manifest,
    )
    modes = (
        set(re.findall(r"(?m)^[ \t]+-[ \t]*['\"]?(2d|3d)['\"]?[ \t]*$", block.group(1)))
        if block
        else set()
    )
    dimensions_by_modes = {
        frozenset({"2d"}): "2d",
        frozenset({"3d"}): "3d",
        frozenset({"2d", "3d"}): "both",
    }
    dimension = dimensions_by_modes.get(frozenset(modes))
    if dimension is None:
        validation.error(
            "E_RUN_MANIFEST_RENDER_MODES",
            "run-manifest render_modes must contain 2d, 3d, or both",
            manifest_path,
        )
    return dimension, manifest_path


def check_final_lesson_coverage(validation: Validation) -> None:
    if validation.renderer_declarations == 0:
        validation.error(
            "E_FINAL_NO_LESSONS",
            "final delivery requires at least one concrete Lesson definition",
            validation.root / "app" / "src" / "lessons.ts",
        )
    if validation.exported_lessons_empty:
        validation.error(
            "E_FINAL_LESSONS_NOT_EXPORTED",
            "final delivery cannot export an empty lessons array",
            validation.root / "app" / "src" / "lessons.ts",
        )

    dimension, _dimension_path = requested_dimension(validation)
    if dimension is None:
        return
    required_by_dimension = {
        "2d": {"canvas2d"},
        "3d": {"three"},
        "both": {"canvas2d", "three"},
    }
    missing = required_by_dimension[dimension] - validation.renderer_kinds
    if missing:
        validation.error(
            "E_FINAL_RENDERER_COVERAGE",
            f"request dimension {dimension!r} requires renderer coverage: {', '.join(sorted(missing))}",
            validation.root / "app" / "src",
        )


def make_report(validation: Validation, require_final: bool) -> dict[str, object]:
    return {
        "schema_version": 2,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "workspace": str(validation.root),
        "ok": not validation.errors,
        "require_final": require_final,
        "summary": {
            "errors": len(validation.errors),
            "warnings": len(validation.warnings),
            "lesson_files": validation.lesson_files,
            "renderer_declarations": validation.renderer_declarations,
        },
        "issues": [asdict(issue) for issue in validation.issues],
        "disclaimer": DISCLAIMER,
    }


def write_report(path: Path, report: dict[str, object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.workspace.expanduser().resolve()
    if not root.is_dir():
        message = f"ERROR E_WORKSPACE: workspace directory does not exist: {root}"
        if args.format == "json":
            print(json.dumps({"ok": False, "error": message}, ensure_ascii=False, indent=2))
        else:
            print(message, file=sys.stderr)
        return 2

    try:
        check_workspace(root)
        validate_exchange(root, final=args.require_final)
        validate_traceability(root, final=args.require_final)
    except (ValueError, KeyError, TypeError, OSError) as exc:
        print(f"FAIL: {exc}")
        return 1
    validation = Validation(root)
    check_structure(validation)
    check_lesson_source(validation)
    if args.require_final:
        check_final_lesson_coverage(validation)
        check_final(validation)
    report = make_report(validation, args.require_final)

    report_path = args.report.expanduser().resolve() if args.report else root / "validation" / "static-report.json"
    try:
        inside(root, report_path.relative_to(root).as_posix(), exists=False)
        write_report(report_path, report)
    except (OSError, UnicodeError, ValueError) as exc:
        print(f"ERROR E_REPORT_WRITE: {exc}", file=sys.stderr)
        return 2

    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        status = "PASS" if report["ok"] else "FAIL"
        summary = report["summary"]
        print(
            f"{status}: {summary['errors']} error(s), {summary['warnings']} warning(s); "
            f"report={report_path}"
        )
        for issue in validation.issues:
            location = f" ({issue.path})" if issue.path else ""
            print(f"{issue.severity.upper()} {issue.code}: {issue.message}{location}")
        print(f"NOTE: {DISCLAIMER}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
