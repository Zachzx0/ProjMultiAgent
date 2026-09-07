#!/usr/bin/env python3
"""Fail closed on Novel DNA memory fields that are unsafe for active novel prompts."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import yaml


FORBIDDEN_KEYS = {
    "lexicon_allow",
    "speech_signature",
    "voice_signature",
    "signature_phrases",
    "evidence_paragraph",
    "evidence_paragraphs",
    "source_paragraph",
    "source_paragraphs",
    "imitation_prompt",
}


def forbidden_paths(value: object, prefix: str = "") -> list[str]:
    result: list[str] = []
    if isinstance(value, dict):
        for key, child in value.items():
            name = str(key)
            path = f"{prefix}.{name}" if prefix else name
            if name.lower() in FORBIDDEN_KEYS:
                result.append(path)
            result.extend(forbidden_paths(child, path))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            result.extend(forbidden_paths(child, f"{prefix}[{index}]"))
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path)
    parser.add_argument("--for-activation", action="store_true")
    args = parser.parse_args()
    path = args.pack.expanduser().resolve()
    if not path.is_file():
        raise SystemExit(f"Memory pack does not exist: {path}")
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, yaml.YAMLError) as exc:
        print(json.dumps({"compatible": False, "reason": "unreadable_or_invalid", "error": type(exc).__name__}))
        return 1
    if not isinstance(data, dict):
        print(json.dumps({"compatible": False, "reason": "root_must_be_mapping"}))
        return 1

    forbidden = forbidden_paths(data)
    artifact_errors: list[str] = []
    artifacts = data.get("artifacts", [])
    if not isinstance(artifacts, list):
        artifact_errors.append("artifacts must be a list")
        artifacts = []
    for index, entry in enumerate(artifacts):
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str) or not isinstance(entry.get("hash"), str):
            artifact_errors.append(f"artifacts[{index}] must contain path and hash")
            continue
        artifact = (path.parent / entry["path"]).resolve()
        try:
            artifact.relative_to(path.parent)
        except ValueError:
            artifact_errors.append(f"artifacts[{index}] escapes the memory-pack directory")
            continue
        if not artifact.is_file() or artifact.suffix.lower() not in {".yaml", ".yml", ".json"}:
            artifact_errors.append(f"artifacts[{index}] must be an existing structured YAML or JSON file")
            continue
        actual_hash = "sha256:" + hashlib.sha256(artifact.read_bytes()).hexdigest()
        if entry["hash"].lower() != actual_hash:
            artifact_errors.append(f"artifacts[{index}] hash mismatch")
            continue
        child = yaml.safe_load(artifact.read_text(encoding="utf-8"))
        forbidden.extend(f"artifacts[{index}].{item}" for item in forbidden_paths(child))
    compatible = not forbidden
    compatible = compatible and not artifact_errors
    activation_ready = compatible and data.get("approved") is True
    result = {
        "schema_version": 1,
        "compatible": compatible,
        "activation_ready": activation_ready,
        "approved": data.get("approved") is True,
        "forbidden_paths": forbidden,
        "artifact_errors": artifact_errors,
        "policy": "high_level_controls_only",
    }
    if args.for_activation and not activation_ready:
        result["reason"] = "unsafe_or_unapproved"
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if compatible and (not args.for_activation or activation_ready) else 1


if __name__ == "__main__":
    sys.exit(main())
