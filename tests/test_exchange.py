"""Behavioral integration tests. Production Skills do not import this harness."""
from __future__ import annotations
import copy
import importlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
import yaml
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[1]
SPECS = [("multi-agent-code-analysis", "analysis_exchange"), ("multi-agent-novel", "novel_exchange"), ("html-logic-animation", "animation_exchange")]
MODULES = []
for folder, name in SPECS:
    sys.path.insert(0, str(REPO / ".agents/skills" / folder / "scripts"))
    MODULES.append(importlib.import_module(name))


class ExchangeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.project = Path(self.tmp.name)
        self.roots = {}
        for mod in MODULES:
            root = self.project / mod.ROOT_NAME / "example"
            root.mkdir(parents=True)
            meta = {"schema_version": mod.VERSION, "run_id": mod.SKILL + "-run", "phase": "intake"}
            (root / mod.MANIFEST).write_text(json.dumps(meta), encoding="utf-8")
            mod.initialize(root, meta["run_id"])
            (root / "artifact.json").write_text(json.dumps({"steps": {"S01": "bounded evidence"}, "large": "x" * 14000}), encoding="utf-8")
            self.roots[mod.SKILL] = root

    def local_ref(self, mod):
        root = self.roots[mod.SKILL]
        return {"path": "artifact.json", "sha256": mod.digest(root / "artifact.json")}

    def ext_ref(self, source):
        return {**self.local_ref(source), "workspace": source.ROOT_NAME + "/example",
                "source_skill": source.SKILL, "source_run_id": source.SKILL + "-run", "selectors": ["/steps/S01"]}

    def intake(self, source, target):
        return {"schema": target.INTAKE_SCHEMA, "call_id": "call1", "parent_call_id": "root",
                "root_run_id": source.SKILL + "-run", "objective": "Explain selected evidence",
                "capability": sorted(target.CAPABILITIES[target.SKILL])[0], "required": True,
                "parameters": {"model": "test", "contract": "v1"}, "authorization": {"external_writes": False},
                "inputs": [self.ext_ref(source)], "ancestry": [{"skill": source.SKILL, "run_id": source.SKILL + "-run",
                "capability": "test", "signature": "original-task"}]}

    def receipt(self, mod):
        value = {key: [] for key in mod.RECEIPT_FIELDS}
        value.update(schema=mod.SCHEMA, status="completed", task_id="T1", outputs=[self.local_ref(mod)],
                     next_action="review", blockers=[])
        if mod.SKILL == "code-analysis":
            value["coverage"] = {"files": 1}
        elif mod.SKILL == "novel":
            value.update(role="dialogue", component_hashes={}, deltas_ref=None, learning_status="not_needed")
        else:
            value.update(chain_versions={}, render_modes=["2d"])
        return value

    def test_six_directions_read_only(self):
        for source in MODULES:
            for target in MODULES:
                if source is target:
                    continue
                with self.subTest(source=source.SKILL, target=target.SKILL):
                    before = source.digest(self.roots[source.SKILL] / "artifact.json")
                    result = target.intake(self.roots[target.SKILL], self.project, self.intake(source, target))
                    self.assertEqual(result["status"], "accepted")
                    self.assertEqual(before, source.digest(self.roots[source.SKILL] / "artifact.json"))

    def test_six_native_results_and_optional_failure(self):
        for source in MODULES:
            for target in MODULES:
                if source is target:
                    continue
                root = self.roots[source.SKILL]
                inbound = self.intake(source, target)
                accepted = target.intake(self.roots[target.SKILL], self.project, inbound)
                call = {"schema": source.SKILL + "-call/v" + str(source.VERSION), "call_id": "call1",
                        "signature": accepted["signature"], "target_skill": target.SKILL,
                        "required": False, "inputs": inbound["inputs"]}
                call_path = root / "state/outbound-calls/call1.json"
                call_path.write_text(json.dumps(call), encoding="utf-8")
                state = source.read(root / "state/exchange.json")
                state["calls"] = [{"path": "state/outbound-calls/call1.json", "sha256": source.digest(call_path)}]
                (root / "state/exchange.json").write_text(json.dumps(state), encoding="utf-8")
                native = self.receipt(target)
                native.update(call_id="call1", input_signature=accepted["signature"])
                receipt_path = self.roots[target.SKILL] / "state/handoffs/result.json"
                receipt_path.write_text(json.dumps(native), encoding="utf-8")
                ref = {**self.ext_ref(target), "path": "state/handoffs/result.json", "sha256": target.digest(receipt_path)}
                result = {"call_id": "call1", "call_path": "state/outbound-calls/call1.json",
                          "signature": accepted["signature"], "receipt": ref}
                self.assertEqual(source.external_result(root, self.project, result)["status"], "accepted")
                native.update(status="failed", outputs=[], blockers=["cannot finish"])
                receipt_path.write_text(json.dumps(native), encoding="utf-8")
                ref["sha256"] = target.digest(receipt_path)
                self.assertEqual(source.external_result(root, self.project, result)["status"], "optional_failed")
                call["required"] = True
                call_path.write_text(json.dumps(call), encoding="utf-8")
                state["calls"][0]["sha256"] = source.digest(call_path)
                (root / "state/exchange.json").write_text(json.dumps(state), encoding="utf-8")
                self.assertEqual(source.external_result(root, self.project, result)["status"], "blocked")

    def test_external_selector_grant_is_enforced(self):
        source, target = MODULES[:2]
        request = {"queries": [{"ref": self.ext_ref(source), "selector": "/large"}]}
        with self.assertRaisesRegex(target.ExchangeError, "selector"):
            target.query(self.roots[target.SKILL], self.project, request)
        root = self.roots[target.SKILL]
        accepted = self.intake(source, target)
        path = root / "state/inbound-calls/call1.json"
        path.write_text(json.dumps(accepted), encoding="utf-8")
        state = target.read(root / "state/exchange.json")
        state["inputs"] = [{"path": "state/inbound-calls/call1.json", "sha256": target.digest(path)}]
        (root / "state/exchange.json").write_text(json.dumps(state), encoding="utf-8")
        request["queries"][0]["selector"] = "/steps/S01"
        self.assertIn("bounded evidence", target.query(root, self.project, request)["content_fragment"])
        request["queries"][0]["ref"]["selectors"] = ["/large"]
        request["queries"][0]["selector"] = "/large"
        with self.assertRaisesRegex(target.ExchangeError, "grant"):
            target.query(root, self.project, request)

    def test_final_validation_requires_pending_calls(self):
        for mod in MODULES:
            root = self.roots[mod.SKILL]
            target = next(m for m in MODULES if m is not mod)
            call = {"schema": mod.SKILL + "-call/v" + str(mod.VERSION), "call_id": "pending", "signature": "a" * 64,
                    "target_skill": target.SKILL, "required": True, "inputs": [self.ext_ref(mod)]}
            path = root / "state/outbound-calls/pending.json"
            path.write_text(json.dumps(call), encoding="utf-8")
            state = mod.read(root / "state/exchange.json")
            state["calls"] = [{"path": "state/outbound-calls/pending.json", "sha256": mod.digest(path)}]
            (root / "state/exchange.json").write_text(json.dumps(state), encoding="utf-8")
            with self.assertRaisesRegex(mod.ExchangeError, "required call"):
                mod.validate_exchange(root, final=True)

    def test_foreign_receipt_is_not_local_receipt(self):
        for mod in MODULES:
            value = self.receipt(mod)
            self.assertEqual(mod.receipt(self.roots[mod.SKILL], value)["status"], "completed")
            for other in MODULES:
                if other is not mod:
                    with self.assertRaises(other.ExchangeError):
                        other.receipt(self.roots[other.SKILL], value)

    def test_missing_fields_invalid_status_and_hash(self):
        for mod in MODULES:
            for mutate in (lambda v: v.pop("task_id"), lambda v: v.update(status="imaginary"),
                           lambda v: v["outputs"][0].update(sha256="0" * 64)):
                value = self.receipt(mod)
                mutate(value)
                with self.assertRaises(mod.ExchangeError):
                    mod.receipt(self.roots[mod.SKILL], value)

    def test_traversal_and_missing_files(self):
        for mod in MODULES:
            for path in ("../artifact.json", "/etc/passwd", "C:/other/file", "state/../../x", "absent.json"):
                with self.assertRaises(mod.ExchangeError):
                    mod.check_ref(self.roots[mod.SKILL], {"path": path, "sha256": "a" * 64})

    def test_nested_workspace_rejected(self):
        for mod in MODULES:
            parent = self.roots[mod.SKILL]
            nested = parent / mod.ROOT_NAME / "nested"
            nested.mkdir(parents=True)
            (nested / mod.MANIFEST).write_text(json.dumps({"schema_version": mod.VERSION, "run_id": "nested"}), encoding="utf-8")
            with self.assertRaisesRegex(mod.ExchangeError, "nested"):
                mod.initialize(nested, "nested")

    def test_code_index_coverage_and_stale_evidence(self):
        mod, root = MODULES[0], self.roots[MODULES[0].SKILL]
        source = self.project / "source"
        source.mkdir()
        (source / "app.py").write_text("def login():\n    return True\n", encoding="utf-8")
        meta = mod.workspace(root)
        meta["source_project"] = str(source)
        (root / mod.MANIFEST).write_text(json.dumps(meta), encoding="utf-8")
        (root / "inventory").mkdir()
        source_hash = mod.digest(source / "app.py")
        (root / "inventory/files.json").write_text(json.dumps({"files": [{"source_path": "app.py",
            "classification": "included", "sha256": source_hash}]}), encoding="utf-8")
        record = {"schema": "code-analysis-symbol/v2", "id": "file:app", "source_path": "app.py",
                  "source_hash": source_hash, "kind": "file", "symbol": "", "lines": [1, 2],
                  "relations": [], "calls": [], "state": [], "side_effects": [], "evidence": [], "confidence": "high"}
        (root / "syntax/index/shard.jsonl").write_text(json.dumps(record) + "\n", encoding="utf-8")
        self.assertEqual(mod.validate_index(root, final=True)["file_count"], 1)
        (source / "app.py").write_text("def login():\n    return False\n", encoding="utf-8")
        with self.assertRaisesRegex(mod.ExchangeError, "stale"):
            mod.validate_index(root, final=True)

    def test_external_stale_input(self):
        source, target = MODULES[:2]
        packet = self.intake(source, target)
        (self.roots[source.SKILL] / "artifact.json").write_text("{}", encoding="utf-8")
        with self.assertRaises(target.ExchangeError):
            target.intake(self.roots[target.SKILL], self.project, packet)

    def test_depth_three_allowed_four_rejected_and_signature_cycle(self):
        source, target = MODULES[:2]
        packet = self.intake(source, target)
        for n in (2, 3):
            packet["ancestry"].append({"skill": source.SKILL, "run_id": "run" + str(n), "capability": "test", "signature": "s" + str(n)})
        accepted = target.intake(self.roots[target.SKILL], self.project, packet)
        self.assertEqual(accepted["depth"], 3)
        packet["ancestry"][0]["signature"] = accepted["signature"]
        with self.assertRaisesRegex(target.ExchangeError, "cycle"):
            target.intake(self.roots[target.SKILL], self.project, packet)
        packet["ancestry"].append(packet["ancestry"][0])
        with self.assertRaisesRegex(target.ExchangeError, "depth"):
            target.intake(self.roots[target.SKILL], self.project, packet)

    def test_query_batch_and_pagination_and_selective_cost(self):
        for mod in MODULES:
            request = {"queries": [{"ref": self.local_ref(mod), "selector": "/steps/S01"}]}
            out = mod.query(self.roots[mod.SKILL], self.project, request)
            self.assertIn("bounded evidence", out["content_fragment"])
            self.assertLess(len(out["content_fragment"]), 300)
            request["queries"][0]["selector"] = "/large"
            out = mod.query(self.roots[mod.SKILL], self.project, request)
            chunks = [out["content_fragment"]]
            while out["next_cursor"]:
                request["cursor"] = out["next_cursor"]
                out = mod.query(self.roots[mod.SKILL], self.project, request)
                chunks.append(out["content_fragment"])
            self.assertEqual(len(json.loads("".join(chunks))[0]["value"]), 14000)

    def test_old_workspaces_rejected_without_writes(self):
        for mod in MODULES:
            path = self.roots[mod.SKILL] / mod.MANIFEST
            path.write_text('{"schema_version": 1, "run_id": "old"}', encoding="utf-8")
            before = path.read_bytes()
            with self.assertRaisesRegex(mod.ExchangeError, "unsupported_workspace"):
                mod.workspace(path.parent)
            self.assertEqual(before, path.read_bytes())

    def test_packet_component_dependencies(self):
        mod = MODULES[1]
        root = self.roots[mod.SKILL]
        spec = {"chapter_id": "V01-S01-C001", "contract_hash": "sha256:" + "a" * 64,
                "core": {"pov": "third", "hard_constraints": ["no forbidden reveal"]},
                "assigned_roles": ["dialogue", "environment"], "lane_modes": {"dialogue": "prose", "environment": "constraints"},
                "prose_owners": {"B1": "dialogue"}, "role_beats": {"dialogue": ["B1"], "environment": ["B1"]},
                "beats": {"B1": {"event": "meet", "roles": {"dialogue": {"goal": "ask"}, "environment": {"room": "dark"}}}}}
        ref = mod.build_packet(root, copy.deepcopy(spec), "packets/V01-S01-C001/v001")
        manifest, hashes = mod.packet_components(root, ref["path"])
        layer = {"component_hashes": {k: hashes[k] for k in manifest["role_dependencies"]["environment"]}}
        spec["beats"]["B1"]["roles"]["dialogue"]["goal"] = "answer"
        ref2 = mod.build_packet(root, copy.deepcopy(spec), "packets/V01-S01-C001/v002")
        mod.check_layer(root, ref2["path"], "environment", layer)
        spec["core"]["pov"] = "first"
        ref3 = mod.build_packet(root, copy.deepcopy(spec), "packets/V01-S01-C001/v003")
        with self.assertRaisesRegex(mod.ExchangeError, "stale"):
            mod.check_layer(root, ref3["path"], "environment", layer)
        tasks = {"d": {"component_hashes": {"view:dialogue": "old"}}, "e": {"component_hashes": {"view:environment": "x"}},
                 "integrate": {"depends_on_tasks": ["d", "e"]}, "review": {"depends_on_tasks": ["integrate"]}}
        self.assertEqual(mod.stale_descendants(tasks, ["view:dialogue"]), ["d", "integrate", "review"])

    def test_pass_requires_evidence_and_fail_requires_findings(self):
        mod = MODULES[2]
        report = {"schema": "html-animation-validation/v2", "report_id": "R1", "validator_role": "html_animation_logic_validator",
                  "criteria_set": "logic/v2", "criteria_hash": "a" * 64, "gate": "G3", "verdict": "PASS",
                  "artifact": self.local_ref(mod), "checked_ids": ["S1"], "evidence_refs": [self.local_ref(mod)]}
        mod.validation_receipt(self.roots[mod.SKILL], report)
        report["evidence_refs"] = []
        with self.assertRaises(mod.ExchangeError):
            mod.validation_receipt(self.roots[mod.SKILL], report)
        report["evidence_refs"] = [self.local_ref(mod)]
        report["verdict"] = "FAIL"
        with self.assertRaises(mod.ExchangeError):
            mod.validation_receipt(self.roots[mod.SKILL], report)

    def test_empty_animation_cannot_pass_final(self):
        mod = MODULES[2]
        with self.assertRaises(mod.ExchangeError):
            mod.validate_traceability(self.roots[mod.SKILL], final=True)

    def complete_animation(self, modes):
        mod, root = MODULES[2], self.roots[MODULES[2].SKILL]
        chain = self.local_ref(mod)
        meta = mod.workspace(root)
        meta.update(render_modes=modes, frozen_logic_chains=[{"chain_id": "LC1", "version": 1,
                    "artifact": chain, "critical_step_ids": ["LC1:S1"]}])
        (root / mod.MANIFEST).write_text(json.dumps(meta), encoding="utf-8")
        (root / "logic").mkdir()
        (root / "logic/selection.yaml").write_text(json.dumps({"selected_union": ["LC1"], "selected_by_user": ["LC1"], "selected_by_director": []}), encoding="utf-8")
        (root / "dist").mkdir()
        (root / "dist/index.html").write_text("<!doctype html><p>Fixture</p>", encoding="utf-8")
        html = {"path": "dist/index.html", "sha256": mod.digest(root / "dist/index.html")}
        data = {"schema": "html-animation-traceability/v2", "steps": [{"step_id": "LC1:S1", "scene_id": "SC1",
                "critical": True, "oracle": "result equals 1", "mappings": []}], "lessons": [], "reports": []}
        def report(rid, gate, artifact, role="html_animation_logic_validator", evidence=None, checked=None):
            value = {"schema": "html-animation-validation/v2", "report_id": rid, "validator_role": role,
                     "criteria_set": "fixture/v2", "criteria_hash": "a" * 64, "gate": gate, "verdict": "PASS",
                     "artifact": artifact, "checked_ids": checked or ["LC1:S1"], "evidence_refs": evidence or [chain]}
            relative = "state/handoffs/" + rid + ".json"
            (root / relative).write_text(json.dumps(value), encoding="utf-8")
            data["reports"].append({"path": relative, "sha256": mod.digest(root / relative)})
        report("freeze", "G1", chain)
        for mode in modes:
            relative = "lesson-" + mode + ".ts"
            (root / relative).write_text("// fixture " + mode, encoding="utf-8")
            ref = {"path": relative, "sha256": mod.digest(root / relative)}
            data["lessons"].append({"lesson_id": mode, "chain_id": "LC1", "chain_version": 1,
                 "chain_ref": chain, "artifact": ref, "render_mode": mode, "semantic_frame_ids": ["F1"]})
            data["steps"][0]["mappings"].append({"lesson_id": mode, "frame_id": "F1", "visible_ids": ["node"], "report_ids": [mode + "G3"]})
            for gate in ("G2", "G3", "G4"):
                report(mode + gate, gate, ref)
        if len(modes) == 2:
            report("cross", "G5", chain, evidence=[l["artifact"] for l in data["lessons"]], checked=["LC1"])
        report("final-logic", "G6", html)
        report("final-visual", "G6", html, "html_animation_visual_validator")
        (root / "traceability.json").write_text(json.dumps(data), encoding="utf-8")
        return data

    def test_complete_animation_and_current_fail_not_overridden(self):
        mod, root = MODULES[2], self.roots[MODULES[2].SKILL]
        data = self.complete_animation(["2d", "3d"])
        mod.validate_traceability(root, final=True)
        path = root / "state/handoffs/2dG4.json"
        report = mod.read(path)
        report["verdict"] = "FAIL"
        report["findings"] = [{"criterion_id": "visibility", "severity": "major", "expected": "visible",
            "actual": "hidden", "evidence": "frame1", "reproduction": "seek F1", "owner": "2d",
            "failure_signature": "hidden-label"}]
        path.write_text(json.dumps(report), encoding="utf-8")
        next(r for r in data["reports"] if r["path"] == "state/handoffs/2dG4.json")["sha256"] = mod.digest(path)
        (root / "traceability.json").write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(mod.ExchangeError, "failed report"):
            mod.validate_traceability(root, final=True)
        receipt = self.receipt(mod)
        receipt["validation_refs"] = [{"path": "state/handoffs/2dG4.json", "sha256": mod.digest(path)}]
        with self.assertRaisesRegex(mod.ExchangeError, "failed gate"):
            mod.receipt(root, receipt)

    def test_cross_mode_and_critical_coverage_not_global_pass(self):
        mod, root = MODULES[2], self.roots[MODULES[2].SKILL]
        data = self.complete_animation(["2d", "3d"])
        path = root / "state/handoffs/cross.json"
        report = mod.read(path)
        report["checked_ids"] = ["another-chain"]
        path.write_text(json.dumps(report), encoding="utf-8")
        next(r for r in data["reports"] if r["path"] == "state/handoffs/cross.json")["sha256"] = mod.digest(path)
        (root / "traceability.json").write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(mod.ExchangeError, "G5"):
            mod.validate_traceability(root, final=True)
        data["steps"][0]["critical"] = False
        (root / "traceability.json").write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(mod.ExchangeError, "downgraded"):
            mod.validate_traceability(root, final=True)

    def test_compose_checks_hash_and_does_not_echo_body(self):
        for mod in MODULES:
            root = self.roots[mod.SKILL]
            request = {"output_path": "reports/assembled.md", "parts": [{"text": "# Report"}, {"ref": self.local_ref(mod)}]}
            result = mod.compose(root, request)
            self.assertLess(len(json.dumps(result)), 300)
            self.assertIn("x" * 14000, (root / "reports/assembled.md").read_text(encoding="utf-8"))
            with self.assertRaises(mod.ExchangeError):
                mod.compose(root, request)

    def test_all_three_real_initializers_and_validators(self):
        source = self.project / "source"
        source.mkdir()
        analysis = importlib.import_module("init_analysis")
        with patch.object(analysis, "PROJECT_ROOT", self.project):
            result = analysis.initialize_analysis(slug="fresh", source_project=source, base_model="base", model_ladder=["base", "higher"])
        ca_root = Path(result["workspace"])
        self.assertEqual(MODULES[0].read(ca_root / "analysis.json")["annotation_mode"], "indexed")
        novel_script = REPO / ".agents/skills/multi-agent-novel/scripts/init_novel.py"
        proc = subprocess.run([sys.executable, str(novel_script), "--slug", "fresh", "--title", "Example",
                               "--root", str(self.project / "novels")], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        lib = self.project / "library"
        (lib / "src").mkdir(parents=True)
        (lib / "package.json").write_text('{"name":"fixture","version":"1.0.0","type":"module"}', encoding="utf-8")
        (lib / "src/index.ts").write_text("export {};", encoding="utf-8")
        anim_script = REPO / ".agents/skills/html-logic-animation/scripts/init_animation.py"
        proc = subprocess.run([sys.executable, str(anim_script), "fresh", "--prompt", "Explain addition",
                               "--library", str(lib), "--output-root", str(self.project / "animations")], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        for folder, script, root in (
            ("multi-agent-code-analysis", "validate_analysis.py", ca_root),
            ("multi-agent-novel", "validate_novel.py", self.project / "novels/fresh"),
            ("html-logic-animation", "validate_animation.py", self.project / "animations/fresh")
        ):
            with self.subTest(folder=folder):
                proc = subprocess.run([sys.executable, str(REPO / ".agents/skills" / folder / "scripts" / script), str(root)],
                                      capture_output=True, text=True, encoding="utf-8")
                self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)


if __name__ == "__main__":
    unittest.main()
