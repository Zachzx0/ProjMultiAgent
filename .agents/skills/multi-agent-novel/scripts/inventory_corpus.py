#!/usr/bin/env python3
"""Create a metadata-only inventory for a local fiction corpus."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path


SUPPORTED = {".pdf", ".txt", ".md", ".docx", ".epub"}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return "sha256:" + digest.hexdigest()


def pdf_metadata(path: Path) -> dict:
    try:
        from pypdf import PdfReader
    except ImportError:
        return {"page_count": None, "text_layer": "unknown", "pdf_error": "pypdf_unavailable"}
    try:
        reader = PdfReader(str(path), strict=False)
        page_count = len(reader.pages)
        indexes = sorted(set(i for i in (0, page_count // 2, page_count - 1) if 0 <= i < page_count))
        sampled_chars = 0
        for index in indexes:
            try:
                sampled_chars += len(reader.pages[index].extract_text() or "")
            except Exception:
                pass
        if sampled_chars >= 300:
            text_layer = "extractable"
        elif sampled_chars:
            text_layer = "sparse"
        else:
            text_layer = "scan_only"
        return {"page_count": page_count, "sampled_text_chars": sampled_chars, "text_layer": text_layer}
    except Exception as exc:
        return {"page_count": None, "text_layer": "unknown", "pdf_error": type(exc).__name__}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    source = args.source.expanduser().resolve()
    if not source.is_dir():
        raise SystemExit(f"Corpus directory does not exist: {source}")

    files = []
    for path in sorted(p for p in source.rglob("*") if p.is_file() and p.suffix.lower() in SUPPORTED):
        if ".agent-cli" in path.parts:
            continue

        entry = {
            "path": path.relative_to(source).as_posix(),
            "format": path.suffix.lower().lstrip("."),
            "bytes": path.stat().st_size,
            "sha256": sha256(path),
            "copyright_use": "analysis_only",
        }
        if path.suffix.lower() == ".pdf":
            entry.update(pdf_metadata(path))
        files.append(entry)

    result = {
        "schema_version": 2,
        "source_root": str(source),
        "file_count": len(files),
        "total_bytes": sum(item["bytes"] for item in files),
        "files": files,
    }
    payload = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        output = args.output.expanduser().resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(payload + "\n", encoding="utf-8")
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
