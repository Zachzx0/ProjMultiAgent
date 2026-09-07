"""Reproducible payload proxy, not billed-token or model-quality benchmarking."""
import json
import tempfile
from pathlib import Path
from test_exchange import MODULES


def measure():
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp)
        for mod in MODULES:
            root = project / mod.ROOT_NAME / "bench"
            root.mkdir(parents=True)
            (root / mod.MANIFEST).write_text(json.dumps({"schema_version": mod.VERSION, "run_id": "bench"}), encoding="utf-8")
            mod.initialize(root, "bench")
            data = {"relevant": {"step": "S01", "fact": "Queue head advances by one.", "constraint": "Preserve order."},
                    "other_sections": ["Unrelated archived context."] * 1000}
            path = root / "fixture.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            request = {"queries": [{"ref": {"path": "fixture.json", "sha256": mod.digest(path)}, "selector": "/relevant"}]}
            result = mod.query(root, project, request)
            baseline = len(path.read_bytes())
            response = len(json.dumps(result, ensure_ascii=False).encode())
            results.append({"skill": mod.SKILL, "full_fixture_bytes": baseline, "selected_response_bytes": response,
                            "reduction_percent": round(100 * (1 - response / baseline), 2)})
    return {"measurement": "synthetic_tool_payload_bytes", "actual_model_usage": None,
            "limitations": "Does not measure reasoning, billing, final prose quality, or actual task-level savings.",
            "results": results}


if __name__ == "__main__":
    print(json.dumps(measure(), ensure_ascii=False, indent=2))
