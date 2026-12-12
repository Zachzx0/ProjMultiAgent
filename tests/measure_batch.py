"""Time a repeated JSONL query in-process against the former per-selector algorithm."""
import json
import statistics
import tempfile
import time
from pathlib import Path

from test_exchange import MODULES


ROWS = 2000
SELECTORS = 12
SAMPLES = 5


def create_fixture(mod, project):
    root = project / mod.ROOT_NAME / "bench"
    root.mkdir(parents=True)
    meta = {"schema_version": mod.VERSION, "run_id": "bench"}
    (root / mod.MANIFEST).write_text(json.dumps(meta), encoding="utf-8")
    mod.initialize(root, "bench")

    path = root / "index.jsonl"
    with path.open("w", encoding="utf-8") as stream:
        for i in range(ROWS):
            row = {"id": str(i), "symbol": f"step_{i}", "source_path": f"src/{i // 10}.py"}
            stream.write(json.dumps(row) + "\n")

    ref = {"path": path.name, "sha256": mod.digest(path)}
    queries = [{"ref": ref, "selector": f"id:{i * ROWS // SELECTORS}"} for i in range(SELECTORS)]
    return root, {"queries": queries}


def baseline_match(mod, path, selector):
    text = path.read_text(encoding="utf-8-sig")
    rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    mod.require(selector.startswith("id:"), "JSONL requires id: selector")
    key = selector[3:]
    matches = [row for row in rows if key in (row.get("id"), row.get("symbol"), row.get("source_path"))]
    mod.require(bool(matches), "selector not found")
    return matches


def baseline(mod, root, project, request):
    """The former local JSONL first-page path, restricted to the fixed unpaginated fixture."""
    mod.workspace(root)
    values = []
    for item in request["queries"]:
        ref = item["ref"]
        path = mod.check_ref(root, ref)
        value = baseline_match(mod, path, item["selector"])
        values.append({"path": ref["path"], "selector": item["selector"], "value": value})

    body = json.dumps(values, ensure_ascii=False, separators=(",", ":"))
    mod.canonical(request["queries"])
    mod.require(len(body) <= 6000, "fixture must fit one page")
    return {"content_fragment": body, "next_cursor": None, "remaining_chars": 0,
            "measurement": "characters_not_tokens"}


def batched(mod, root, project, request):
    return mod.query(root, project, request)


def measure(mod, project):
    root, request = create_fixture(mod, project)
    args = mod, root, project, request
    expected = baseline(*args)
    mod.require(batched(*args) == expected, "warm-up output mismatch")
    timings = {baseline: [], batched: []}

    for i in range(SAMPLES):
        order = (baseline, batched) if i % 2 == 0 else (batched, baseline)
        for run in order:
            start = time.perf_counter_ns()
            result = run(*args)
            timings[run].append((time.perf_counter_ns() - start) / 1_000_000)
            mod.require(result == expected, "benchmark output mismatch")

    before = statistics.median(timings[baseline])
    after = statistics.median(timings[batched])
    return {"skill": mod.SKILL, "baseline_ms": round(before, 3), "batch_ms": round(after, 3),
            "speedup": round(before / after, 2), "identical_results": True}


def main():
    with tempfile.TemporaryDirectory() as tmp:
        results = [measure(mod, Path(tmp)) for mod in MODULES]

    print(json.dumps({"metric": "local_jsonl_median_ms", "rows": ROWS, "selectors": SELECTORS,
                      "samples": SAMPLES, "actual_model_usage": None, "results": results}, indent=2))


if __name__ == "__main__":
    main()
