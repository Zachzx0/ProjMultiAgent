from __future__ import annotations

import json
import re
import statistics
import sys
from pathlib import Path

from pypdf import PdfReader


ROOT = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()


def flatten_outline(items):
    titles = []
    for item in items or []:
        if isinstance(item, list):
            titles.extend(flatten_outline(item))
        else:
            title = getattr(item, "title", None)
            if title:
                titles.append(str(title))
    return titles


def page_indexes(total: int) -> list[int]:
    if total <= 0:
        return []
    raw = list(range(min(12, total)))
    raw += [round((total - 1) * ratio) for ratio in (0.02, 0.08, 0.2, 0.35, 0.5, 0.65, 0.8, 0.92, 0.98)]
    return sorted(set(max(0, min(total - 1, i)) for i in raw))


def safe_text(page) -> str:
    try:
        return page.extract_text() or ""
    except Exception:
        return ""


def clean(text: str) -> str:
    text = text.replace("\x00", "").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def profile(path: Path) -> dict:
    item = {"path": str(path.relative_to(ROOT.parent)), "bytes": path.stat().st_size}
    try:
        reader = PdfReader(str(path), strict=False)
    except Exception as exc:
        item["error"] = f"open: {type(exc).__name__}: {exc}"
        return item

    item["pages"] = len(reader.pages)
    item["encrypted"] = bool(reader.is_encrypted)
    meta = reader.metadata or {}
    item["metadata"] = {str(k): str(v) for k, v in meta.items() if v is not None}
    try:
        item["outline_titles"] = flatten_outline(reader.outline)[:200]
    except Exception:
        item["outline_titles"] = []

    samples = []
    corpus = []
    for idx in page_indexes(len(reader.pages)):
        text = clean(safe_text(reader.pages[idx]))
        corpus.append(text)
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        heading_lines = [
            line for line in lines
            if len(line) <= 50 and re.search(r"(^第.{1,12}[章节回卷部幕篇]($|\s)|^CHAPTER\b|^Chapter\b|^序$|^楔子$|^尾声$|^终章$)", line)
        ]
        samples.append({
            "page": idx + 1,
            "chars": len(text),
            "headings": heading_lines[:8],
            "preview": text[:1200],
        })

    joined = "\n".join(corpus)
    sentences = [s.strip() for s in re.split(r"[。！？!?]+", joined) if s.strip()]
    sentence_lengths = [len(s) for s in sentences]
    lines = [line.strip() for line in joined.splitlines() if line.strip()]
    item["sampled_pages"] = len(samples)
    item["sampled_chars"] = len(joined)
    item["cjk_chars"] = len(re.findall(r"[\u3400-\u9fff]", joined))
    item["dialogue_marks"] = sum(joined.count(mark) for mark in ("“", "”", "「", "」", "『", "』"))
    item["dash_dialogue_lines"] = sum(1 for line in lines if re.match(r"^[—-]{1,2}\s*\S", line))
    item["scene_breaks"] = sum(1 for line in lines if re.fullmatch(r"[*＊#·•\-—= ]{3,}", line))
    item["sentence_count"] = len(sentences)
    item["avg_sentence_chars"] = round(statistics.mean(sentence_lengths), 2) if sentence_lengths else 0
    item["median_sentence_chars"] = round(statistics.median(sentence_lengths), 2) if sentence_lengths else 0
    item["samples"] = samples
    return item


result = [profile(path) for path in sorted(ROOT.rglob("*.pdf"))]
OUT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps([
    {
        key: item.get(key)
        for key in ("path", "pages", "bytes", "sampled_chars", "cjk_chars", "dialogue_marks", "avg_sentence_chars", "error")
    }
    for item in result
], ensure_ascii=False, indent=2))
