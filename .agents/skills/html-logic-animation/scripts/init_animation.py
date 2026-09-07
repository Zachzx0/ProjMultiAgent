#!/usr/bin/env python3
"""Create a non-destructive HTML logic-animation workspace from the starter asset."""

from __future__ import annotations

from animation_exchange import initialize as initialize_exchange

import argparse
import hashlib
import html
import json
import os
import re
import shutil
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse


DEFAULT_LIBRARY = Path(r"E:\LocalProgram\VibeLearn\sth\tutorialAnimGen")
SLUG_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")

EXIT_USAGE = 2
EXIT_SLUG = 20
EXIT_DESTINATION_EXISTS = 21
EXIT_LIBRARY = 22
EXIT_PROMPT = 23
EXIT_TEMPLATE = 24
EXIT_IO = 25


class InitError(Exception):
    def __init__(self, code: str, message: str, exit_code: int) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.exit_code = exit_code


class ClearArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        self.print_usage(sys.stderr)
        print(f"ERROR E_USAGE: {message}", file=sys.stderr)
        raise SystemExit(EXIT_USAGE)


def build_parser() -> argparse.ArgumentParser:
    parser = ClearArgumentParser(
        description="Initialize animations/<slug> without overwriting an existing workspace."
    )
    parser.add_argument("slug", help="Lowercase workspace slug using letters, digits, and hyphens.")
    prompt_group = parser.add_mutually_exclusive_group(required=True)
    prompt_group.add_argument("--prompt", help="Original user request text.")
    prompt_group.add_argument("--prompt-file", type=Path, help="UTF-8 file containing the request.")
    parser.add_argument("--title", help="Display title; defaults to a title derived from the slug.")
    parser.add_argument(
        "--dimension",
        choices=("2d", "3d", "both"),
        default="2d",
        help="Requested output dimension selection.",
    )
    parser.add_argument(
        "--library",
        type=Path,
        default=DEFAULT_LIBRARY,
        help=f"tutorialAnimGen root (default: {DEFAULT_LIBRARY}).",
    )
    parser.add_argument(
        "--output-root",
        type=Path,
        default=Path("animations"),
        help="Parent directory for animation workspaces.",
    )
    parser.add_argument(
        "--source",
        action="append",
        default=[],
        help="A user-supplied local path or URL to record in the source index; repeatable.",
    )
    parser.add_argument("--format", choices=("json", "text"), default="text")
    return parser


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def yaml_scalar(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def render_modes(dimension: str) -> list[str]:
    return ["2d", "3d"] if dimension == "both" else [dimension]


def markdown_cell(value: object) -> str:
    return str(value).replace("\r", " ").replace("\n", " ").replace("|", r"\|")


def render_source_manifest(indexed_sources: list[dict[str, object]]) -> str:
    lines = [
        "# 来源清单",
        "",
        "初始化器只记录用户提供的来源。总控采用来源后补充哈希、revision、用途、置信度和冲突说明。",
        "",
    ]
    if not indexed_sources:
        lines.append("当前没有用户提供的来源。")
        return "\n".join(lines) + "\n"

    lines.extend(
        [
            "| source_id | kind | input | normalized value | exists |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for index, source in enumerate(indexed_sources, start=1):
        exists = source.get("exists", "n/a")
        lines.append(
            "| "
            + " | ".join(
                (
                    f"SRC-{index:03d}",
                    markdown_cell(source.get("kind", "unknown")),
                    markdown_cell(source.get("input", "")),
                    markdown_cell(source.get("value", "")),
                    markdown_cell(exists),
                )
            )
            + " |"
        )
    return "\n".join(lines) + "\n"


def render_run_manifest(
    *,
    run_id: str,
    slug: str,
    title: str,
    dimension: str,
    created_at: str,
) -> str:
    modes = "\n".join(f"  - {mode}" for mode in render_modes(dimension))
    return (
        "schema_version: 2\n"
        f"run_id: {yaml_scalar(run_id)}\n"
        f"slug: {yaml_scalar(slug)}\n"
        f"title: {yaml_scalar(title)}\n"
        f"created_at: {yaml_scalar(created_at)}\n"
        "status: intake\n"
        "phase: intake\n"
        "next_action: start_html_animation_director\n"
        "prompt_ref: request.md\n"
        f"render_modes:\n{modes}\n"
        "project: app\n"
        "source_manifest: sources/manifest.md\n"
        "original_base_model: null\n"
        "model_ladder: []\n"
        "agents: []\n"
        "frozen_logic_chains: []\n"
        "validation_gates: []\n"
        "unresolved_failures: []\n"
        "final_html: dist/index.html\n"
        "physical_single_file: false\n"
    )


def read_prompt(args: argparse.Namespace) -> str:
    if args.prompt is not None:
        prompt = args.prompt.strip()
    else:
        try:
            prompt = args.prompt_file.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeError) as exc:
            raise InitError(
                "E_PROMPT_READ",
                f"could not read UTF-8 prompt file {args.prompt_file}: {exc}",
                EXIT_PROMPT,
            ) from exc
    if not prompt:
        raise InitError("E_PROMPT_EMPTY", "prompt must not be empty", EXIT_PROMPT)
    return prompt


def validate_library(root_value: Path) -> tuple[Path, dict[str, object], Path]:
    root = root_value.expanduser().resolve()
    package_path = root / "package.json"
    entry_path = root / "src" / "index.ts"
    missing = [str(path) for path in (package_path, entry_path) if not path.is_file()]
    if missing:
        raise InitError(
            "E_LIBRARY_CONTRACT",
            "tutorialAnimGen must contain package.json and src/index.ts; missing: " + ", ".join(missing),
            EXIT_LIBRARY,
        )
    try:
        package = json.loads(package_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise InitError(
            "E_LIBRARY_PACKAGE",
            f"could not parse {package_path}: {exc}",
            EXIT_LIBRARY,
        ) from exc
    if not isinstance(package, dict):
        raise InitError(
            "E_LIBRARY_PACKAGE_SHAPE",
            f"{package_path} must contain a JSON object",
            EXIT_LIBRARY,
        )
    return root, package, entry_path


def source_index(values: list[str]) -> list[dict[str, object]]:
    indexed: list[dict[str, object]] = []
    for original in values:
        parsed = urlparse(original)
        if parsed.scheme in {"http", "https"}:
            indexed.append({"input": original, "kind": "url", "value": original})
            continue
        path = Path(original).expanduser().resolve()
        kind = "directory" if path.is_dir() else "file" if path.is_file() else "missing-local-path"
        indexed.append(
            {
                "input": original,
                "kind": kind,
                "value": str(path),
                "exists": path.exists(),
            }
        )
    return indexed


def library_snapshot(root: Path, package: dict[str, object], entry: Path) -> dict[str, object]:
    package_path = root / "package.json"
    exports = [
        line.strip()
        for line in entry.read_text(encoding="utf-8").splitlines()
        if line.strip().startswith("export ")
    ]
    return {
        "captured_at": utc_now(),
        "root": str(root),
        "package": {
            "path": str(package_path),
            "sha256": sha256(package_path),
            "name": package.get("name"),
            "version": package.get("version"),
            "type": package.get("type"),
            "dependencies": package.get("dependencies", {}),
            "devDependencies": package.get("devDependencies", {}),
        },
        "public_entry": {
            "path": str(entry),
            "sha256": sha256(entry),
            "exports": exports,
        },
    }


def configure_project(
    project: Path,
    *,
    slug: str,
    title: str,
    dimension: str,
    library_root: Path,
    library_entry: Path,
    library_package: dict[str, object],
) -> None:
    config_path = project / "animation.config.json"
    package_path = project / "package.json"
    tsconfig_path = project / "tsconfig.json"
    index_path = project / "index.html"
    for required in (config_path, package_path, tsconfig_path, index_path):
        if not required.is_file():
            raise InitError(
                "E_TEMPLATE_CONTRACT",
                f"starter asset is missing {required.relative_to(project)}",
                EXIT_TEMPLATE,
            )

    config = json.loads(config_path.read_text(encoding="utf-8"))
    config.update(
        {
            "slug": slug,
            "title": title,
            "dimension": dimension,
            "outDir": "../dist",
            "libraryRoot": library_root.as_posix(),
            "tutorialAnimEntry": library_entry.as_posix(),
        }
    )
    write_json(config_path, config)

    package = json.loads(package_path.read_text(encoding="utf-8"))
    package["name"] = f"html-logic-animation-{slug}"
    source_dependencies = library_package.get("dependencies", {})
    source_dev_dependencies = library_package.get("devDependencies", {})
    if not isinstance(source_dependencies, dict) or not isinstance(source_dev_dependencies, dict):
        raise InitError(
            "E_LIBRARY_DEPENDENCIES",
            "library dependencies and devDependencies must be JSON objects",
            EXIT_LIBRARY,
        )
    package["dependencies"] = {
        "three": source_dependencies.get("three", "^0.180.0"),
    }
    package["devDependencies"] = {
        "@types/three": source_dev_dependencies.get("@types/three", "^0.180.0"),
        "typescript": source_dev_dependencies.get("typescript", "^5.9.2"),
        "vite": source_dev_dependencies.get("vite", "^7.1.3"),
    }
    write_json(package_path, package)

    tsconfig = json.loads(tsconfig_path.read_text(encoding="utf-8"))
    compiler_options = tsconfig.setdefault("compilerOptions", {})
    if not isinstance(compiler_options, dict):
        raise InitError(
            "E_TEMPLATE_TSCONFIG",
            "starter tsconfig compilerOptions must be a JSON object",
            EXIT_TEMPLATE,
        )
    paths = compiler_options.setdefault("paths", {})
    if not isinstance(paths, dict):
        raise InitError(
            "E_TEMPLATE_TSCONFIG_PATHS",
            "starter tsconfig paths must be a JSON object",
            EXIT_TEMPLATE,
        )
    paths["@tutorial-anim"] = [library_entry.as_posix()]
    write_json(tsconfig_path, tsconfig)

    index_source = index_path.read_text(encoding="utf-8")
    marker = "<title>HTML Logic Animation</title>"
    if marker not in index_source:
        raise InitError(
            "E_TEMPLATE_TITLE_MARKER",
            "starter index.html title marker is missing",
            EXIT_TEMPLATE,
        )
    index_path.write_text(
        index_source.replace(marker, f"<title>{html.escape(title)}</title>", 1),
        encoding="utf-8",
    )


def cleanup_staging(staging: Path, output_root: Path, slug: str) -> None:
    if not staging.exists():
        return
    resolved_staging = staging.resolve()
    resolved_root = output_root.resolve()
    expected_name = re.compile(rf"^\.{re.escape(slug)}-[0-9a-f]{{32}}\.staging$")
    if resolved_staging.parent != resolved_root or not expected_name.fullmatch(resolved_staging.name):
        raise InitError(
            "E_CLEANUP_GUARD",
            f"refusing recursive cleanup outside the verified staging target: {resolved_staging}",
            EXIT_IO,
        )
    try:
        shutil.rmtree(resolved_staging)
    except OSError as exc:
        raise InitError(
            "E_CLEANUP_FAILED",
            f"could not remove verified staging directory {resolved_staging}: {exc}",
            EXIT_IO,
        ) from exc


def create_workspace(args: argparse.Namespace) -> Path:
    slug = args.slug.strip()
    if not SLUG_PATTERN.fullmatch(slug):
        raise InitError(
            "E_SLUG",
            "slug must be 1-64 lowercase letters, digits, or hyphens and cannot start or end with a hyphen",
            EXIT_SLUG,
        )

    prompt = read_prompt(args)
    title = (args.title or slug.replace("-", " ").title()).strip()
    if not title:
        raise InitError("E_TITLE_EMPTY", "title must not be empty", EXIT_SLUG)
    library_root, library_package, library_entry = validate_library(args.library)

    skill_root = Path(__file__).resolve().parents[1]
    template = skill_root / "assets" / "animation-project"
    if not template.is_dir():
        raise InitError(
            "E_TEMPLATE_MISSING",
            f"starter asset directory does not exist: {template}",
            EXIT_TEMPLATE,
        )

    output_root = args.output_root.expanduser().resolve()
    destination = output_root / slug
    if destination.exists():
        raise InitError(
            "E_DESTINATION_EXISTS",
            f"refusing to overwrite existing path: {destination}",
            EXIT_DESTINATION_EXISTS,
        )
    output_root.mkdir(parents=True, exist_ok=True)
    staging = output_root / f".{slug}-{uuid.uuid4().hex}.staging"

    try:
        staging.mkdir()
        for directory in (
            "sources",
            "logic/chains",
            "storyboard",
            "lessons",
            "validation",
            "validation/scenes",
            "validation/integration",
            "dist",
        ):
            (staging / directory).mkdir(parents=True)
        shutil.copytree(template, staging / "app")

        created_at = utc_now()
        run_id = f"html-animation-{uuid.uuid4().hex}"
        indexed_sources = source_index(args.source)
        (staging / "request.md").write_text(
            (
                "# 用户请求\n\n"
                f"{prompt}\n\n"
                "## 初始化参数\n\n"
                f"- slug: {slug}\n"
                f"- title: {title}\n"
                f"- render_modes: {', '.join(render_modes(args.dimension))}\n"
            ),
            encoding="utf-8",
        )
        (staging / "run-manifest.yaml").write_text(
            render_run_manifest(
                run_id=run_id,
                slug=slug,
                title=title,
                dimension=args.dimension,
                created_at=created_at,
            ),
            encoding="utf-8",
        )
        initialize_exchange(staging, run_id)
        (staging / "decisions.md").write_text(
            "# 决策记录\n\n状态：等待总控记录领域路由、逻辑链选择、门禁例外与所有权转交。\n",
            encoding="utf-8",
        )
        (staging / "sources" / "manifest.md").write_text(
            render_source_manifest(indexed_sources),
            encoding="utf-8",
        )
        (staging / "logic" / "terminology.md").write_text(
            "# 术语与符号\n\n状态：等待类型化逻辑分析 Agent 定义术语、符号、坐标系和单位。\n",
            encoding="utf-8",
        )
        (staging / "logic" / "candidates.md").write_text(
            "# 候选逻辑链\n\n状态：等待总控汇总用户关注和教学价值较高的候选逻辑链。\n",
            encoding="utf-8",
        )
        (staging / "logic" / "selection.yaml").write_text(
            (
                "schema_version: 2\n"
                "selected_by_user: []\n"
                "selected_by_director: []\n"
                "selected_union: []\n"
            ),
            encoding="utf-8",
        )
        (staging / "storyboard" / "scene-plan.md").write_text(
            "# 动画故事板\n\n状态：等待总控将已冻结逻辑链映射为场景、语义帧和验证预言。\n",
            encoding="utf-8",
        )
        (staging / "lessons" / "index.md").write_text(
            "# Lesson 索引\n\n状态：等待执行 Agent 在互斥目录中写入独立 2D/3D Lesson。\n",
            encoding="utf-8",
        )
        (staging / "validation" / "summary.md").write_text(
            "# 验证汇总\n\n静态报告由 validate_animation.py 生成；逻辑、视觉和集成结论由验证 Agent 写入各自报告。\n",
            encoding="utf-8",
        )
        (staging / "run-report.md").write_text(
            (
                "# 运行报告\n\n"
                "## 1. 一句话描述\n\n"
                "状态：等待总控概括项目用途、受众与最终结论。\n\n"
                "## 2. 文件夹结构及职责\n\n"
                "状态：等待总控按实际产物列出目录、文件和唯一写入者。\n\n"
                "## 3. 类图\n\n"
                "状态：等待总控写入角色与运行时对象的 Mermaid classDiagram。\n\n"
                "## 4. 入选逻辑推理链\n\n"
                "状态：等待总控按依赖顺序汇总“用户选择链 ∪ 总控重要链”，并在对应步骤嵌入已验证图示或动画。\n\n"
                "## 运行附录\n\n"
                "状态：初始化完成，等待记录模型映射、Agent、来源、Lesson、验证轮次与最终交付。\n"
            ),
            encoding="utf-8",
        )
        write_json(staging / "library-snapshot.json", library_snapshot(library_root, library_package, library_entry))
        write_json(
            staging / "workspace.json",
            {
                "schema_version": 2,
                "created_at": created_at,
                "slug": slug,
                "title": title,
                "dimension": args.dimension,
                "project": "app",
                "request": "request.md",
                "run_manifest": "run-manifest.yaml",
                "source_manifest": "sources/manifest.md",
                "final_html": "dist/index.html",
                "library_snapshot": "library-snapshot.json",
            },
        )

        configure_project(
            staging / "app",
            slug=slug,
            title=title,
            dimension=args.dimension,
            library_root=library_root,
            library_entry=library_entry,
            library_package=library_package,
        )
        if destination.exists():
            raise InitError(
                "E_DESTINATION_RACE",
                f"destination appeared during initialization; refusing to overwrite: {destination}",
                EXIT_DESTINATION_EXISTS,
            )
        os.rename(staging, destination)
        return destination
    except InitError:
        cleanup_staging(staging, output_root, slug)
        raise
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        cleanup_staging(staging, output_root, slug)
        raise InitError("E_INITIALIZE_IO", str(exc), EXIT_IO) from exc


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        destination = create_workspace(args)
    except InitError as error:
        if args.format == "json":
            print(
                json.dumps(
                    {"ok": False, "error": {"code": error.code, "message": error.message}},
                    ensure_ascii=False,
                    indent=2,
                ),
                file=sys.stderr,
            )
        else:
            print(f"ERROR {error.code}: {error.message}", file=sys.stderr)
        return error.exit_code

    payload = {"ok": True, "workspace": str(destination)}
    if args.format == "json":
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(f"workspace={destination}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
