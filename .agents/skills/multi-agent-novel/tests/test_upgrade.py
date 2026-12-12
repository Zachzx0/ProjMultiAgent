from __future__ import annotations

import importlib.util
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

import yaml


SKILL = Path(__file__).resolve().parents[1]
REPO = Path(__file__).resolve().parents[4]
SCRIPTS = SKILL / "scripts"
AGENTS = REPO / ".codex" / "agents"
sys.path.insert(0, str(SCRIPTS))
from novel_exchange import build_packet, packet_components


def run_script(name: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / name), *args],
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
    )


def passing_gates() -> list[str]:
    result: list[str] = []
    for name in ("legal", "platform_safety", "copyright", "hard_user_constraints"):
        result.extend(["--hard-gate", f"{name}=pass"])
    return result


def passing_report(target_hash: str, mode: str = "scored") -> str:
    return (
        "---\n"
        "schema_version: 2\n"
        "decision: pass\n"
        f"mode: {mode}\n"
        f"target_hash: {target_hash}\n"
        "hard_gates:\n"
        "  legal: {status: pass, notes: []}\n"
        "  platform_safety: {status: pass, notes: []}\n"
        "  copyright: {status: pass, notes: []}\n"
        "  hard_user_constraints: {status: pass, notes: []}\n"
        "---\n"
    )


class ReviewGateTests(unittest.TestCase):
    def test_level_zero_is_pass_through_and_hash_bound(self) -> None:
        digest = "sha256:" + "a" * 64
        proc = run_script("review_gate.py", "--level", "0", *passing_gates(), "--target-hash", digest)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["schema_version"], "2.0")
        self.assertEqual(payload["decision"], "pass")
        self.assertEqual(payload["mode"], "pass_through")
        self.assertIsNone(payload["quality_score"])
        self.assertEqual(payload["target_hash"], digest)

    def test_repairable_hard_gate_failure_revises(self) -> None:
        gates = passing_gates()
        legal_index = gates.index("legal=pass")
        gates[legal_index] = "legal=fail"
        proc = run_script(
            "review_gate.py",
            "--level",
            "5",
            *gates,
            "--repairability",
            "repairable",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads(proc.stdout)["decision"], "revise")

    def test_duplicate_dimension_is_rejected(self) -> None:
        proc = run_script(
            "review_gate.py",
            "--level",
            "1",
            *passing_gates(),
            "--dimension",
            "logic=80",
            "--dimension",
            "logic=90",
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("more than once", proc.stderr)


class InitializerTests(unittest.TestCase):
    def test_atomic_initialization_resume_and_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proc = run_script(
                "init_novel.py",
                "--slug",
                "long-run",
                "--title",
                "长篇回归",
                "--root",
                tmp,
                "--planned-chapters",
                "30",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            payload = json.loads(proc.stdout)
            self.assertEqual(payload["planning_mode"], "rolling_wave")
            workspace = Path(payload["workspace"])
            self.assertTrue((workspace / "outline" / "story-ledger.md").is_file())
            self.assertFalse(any(Path(tmp).glob(".long-run.init-*")))

            validation = run_script("validate_novel.py", str(workspace), "--expect-phase", "intake")
            self.assertEqual(validation.returncode, 0, validation.stdout + validation.stderr)
            self.assertTrue(json.loads(validation.stdout)["ok"])

            resume = run_script(
                "init_novel.py",
                "--slug",
                "long-run",
                "--title",
                "长篇回归",
                "--root",
                tmp,
                "--if-exists",
                "resume",
            )
            self.assertEqual(resume.returncode, 0, resume.stderr)
            self.assertEqual(json.loads(resume.stdout)["status"], "existing")

    def test_incomplete_workspace_is_not_treated_as_resumable(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "broken"
            target.mkdir()
            sentinel = target / "user-note.txt"
            sentinel.write_text("preserve me", encoding="utf-8")
            proc = run_script(
                "init_novel.py",
                "--slug",
                "broken",
                "--title",
                "残缺项目",
                "--root",
                tmp,
                "--if-exists",
                "resume",
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("incomplete", proc.stderr)
            self.assertEqual(sentinel.read_text(encoding="utf-8"), "preserve me")

    def test_v1_migration_writes_new_directory_and_preserves_chapter_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            created = run_script(
                "init_novel.py",
                "--slug",
                "legacy",
                "--title",
                "旧项目",
                "--root",
                tmp,
                "--planned-chapters",
                "1",
            )
            self.assertEqual(created.returncode, 0, created.stderr)
            source = Path(json.loads(created.stdout)["workspace"])
            project_path = source / "project.yaml"
            project = yaml.safe_load(project_path.read_text(encoding="utf-8"))
            project["schema_version"] = 1
            project_path.write_text(yaml.safe_dump(project, allow_unicode=True, sort_keys=False), encoding="utf-8")
            state_path = source / "state" / "run-state.yaml"
            state = yaml.safe_load(state_path.read_text(encoding="utf-8"))
            state["schema_version"] = 1
            state_path.write_text(yaml.safe_dump(state, allow_unicode=True, sort_keys=False), encoding="utf-8")
            for relative in (
                "outline/story-ledger.md",
                "research/proposals/_template.yaml",
                "final/_manifest-template.yaml",
            ):
                (source / relative).unlink()
            chapter = source / "chapters" / "C001.md"
            chapter.write_text("---\nchapter_id: C001\nstatus: approved\n---\nunchanged\n", encoding="utf-8")
            before = hashlib.sha256(chapter.read_bytes()).hexdigest()

            inspection = run_script("migrate_novel_v1_to_v2.py", str(source), "--inspect")
            self.assertEqual(inspection.returncode, 0, inspection.stderr)
            self.assertEqual(json.loads(inspection.stdout)["schema_version"], 1)
            output = Path(tmp) / "legacy-v2"
            migrated = run_script(
                "migrate_novel_v1_to_v2.py",
                str(source),
                "--apply",
                "--output",
                str(output),
            )
            self.assertEqual(migrated.returncode, 0, migrated.stdout + migrated.stderr)
            self.assertTrue((output / "outline" / "story-ledger.md").is_file())
            self.assertFalse((source / "outline" / "story-ledger.md").exists())
            self.assertEqual(hashlib.sha256(chapter.read_bytes()).hexdigest(), before)
            self.assertEqual(hashlib.sha256((output / "chapters" / "C001.md").read_bytes()).hexdigest(), before)


class EvidenceAndContractTests(unittest.TestCase):
    def test_inventory_is_metadata_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            corpus = Path(tmp) / "corpus"
            corpus.mkdir()
            secret = "UNIQUE_SOURCE_SENTENCE_DO_NOT_COPY"
            (corpus / "sample.txt").write_text(secret, encoding="utf-8")
            (corpus / ".agent-cli").mkdir()
            (corpus / ".agent-cli" / "packet.txt").write_text("private brief", encoding="utf-8")
            proc = run_script("inventory_corpus.py", str(corpus))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertNotIn(secret, proc.stdout)
            payload = json.loads(proc.stdout)
            self.assertEqual(payload["schema_version"], 2)
            self.assertEqual(payload["file_count"], 1)
            self.assertEqual(payload["files"][0]["copyright_use"], "analysis_only")

    def test_reports_require_structured_frontmatter(self) -> None:
        spec = importlib.util.spec_from_file_location("validate_novel", SCRIPTS / "validate_novel.py")
        module = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as tmp:
            body_only = Path(tmp) / "body.md"
            body_only.write_text("# Notes\ndecision: pass\n", encoding="utf-8")
            self.assertFalse(module.report_passes(body_only))
            report = Path(tmp) / "report.md"
            report.write_text("---\ndecision: PASS\ntarget_hash: sha256:" + "b" * 64 + "\n---\n", encoding="utf-8")
            self.assertTrue(module.report_passes(report))
            self.assertEqual(module.report_target_hash(report), "sha256:" + "b" * 64)

    def test_all_custom_agent_toml_files_parse(self) -> None:
        files = sorted(AGENTS.glob("*.toml"))
        self.assertTrue(files)
        for path in files:
            with self.subTest(path=path.name):
                with path.open("rb") as stream:
                    data = tomllib.load(stream)
                self.assertIn("name", data)
                self.assertIn("developer_instructions", data)

    def test_unsafe_novel_dna_pack_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "memory.yaml"
            pack.write_text(
                "approved: true\nstyle_dna:\n  lexicon_allow: [copied-word]\n",
                encoding="utf-8",
            )
            proc = run_script("validate_memory_pack.py", str(pack), "--for-activation")
            self.assertNotEqual(proc.returncode, 0)
            payload = json.loads(proc.stdout)
            self.assertFalse(payload["compatible"])
            self.assertIn("style_dna.lexicon_allow", payload["forbidden_paths"])

    def test_active_memory_ref_requires_safe_reviewed_confirmed_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            created = run_script(
                "init_novel.py",
                "--slug",
                "memory-gate",
                "--title",
                "记忆闸门",
                "--root",
                tmp,
            )
            self.assertEqual(created.returncode, 0, created.stderr)
            workspace = Path(json.loads(created.stdout)["workspace"])
            manifest = workspace / "learning" / "unsafe" / "memory.yaml"
            manifest.parent.mkdir(parents=True, exist_ok=True)
            manifest.write_text(
                "approved: true\ncharacter_dna:\n  speech_signature: copied cadence\n",
                encoding="utf-8",
            )
            manifest_hash = "sha256:" + hashlib.sha256(manifest.read_bytes()).hexdigest()
            review = workspace / "reviews" / "memory-unsafe.r01.md"
            review.write_text(
                "---\n"
                "decision: pass\n"
                "mode: scored\n"
                f"target_hash: {manifest_hash}\n"
                "hard_gates:\n"
                "  legal: {status: pass}\n"
                "  platform_safety: {status: pass}\n"
                "  copyright: {status: pass}\n"
                "  hard_user_constraints: {status: pass}\n"
                "---\n",
                encoding="utf-8",
            )
            review_hash = "sha256:" + hashlib.sha256(review.read_bytes()).hexdigest()
            state_path = workspace / "state" / "run-state.yaml"
            state = yaml.safe_load(state_path.read_text(encoding="utf-8"))
            state["agent_memory_refs"] = [
                {
                    "manifest_path": manifest.relative_to(workspace).as_posix(),
                    "manifest_hash": manifest_hash,
                    "review_path": review.relative_to(workspace).as_posix(),
                    "review_hash": review_hash,
                    "approved": True,
                    "user_confirmation_event": "E-MEM-001",
                }
            ]
            state_path.write_text(yaml.safe_dump(state, allow_unicode=True, sort_keys=False), encoding="utf-8")
            (workspace / "state" / "events.jsonl").write_text(
                json.dumps(
                    {
                        "event_id": "E-MEM-001",
                        "type": "memory.approved",
                        "actor": "user",
                        "hash": manifest_hash,
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            proc = run_script("validate_novel.py", str(workspace), "--expect-phase", "intake")
            self.assertNotEqual(proc.returncode, 0)
            self.assertTrue(
                any("forbidden source-style memory fields" in item for item in json.loads(proc.stdout)["errors"])
            )


class DynamicRoleValidationTests(unittest.TestCase):
    def make_workspace(self, root: str) -> Path:
        created = run_script(
            "init_novel.py",
            "--slug",
            "dynamic-roles",
            "--title",
            "动态角色",
            "--root",
            root,
            "--planned-chapters",
            "1",
            "--mode",
            "autopilot",
        )
        self.assertEqual(created.returncode, 0, created.stderr)
        workspace = Path(json.loads(created.stdout)["workspace"])

        for relative in ("project.yaml", "requirements.md", "outline/outline.md", "state/run-state.yaml"):
            path = workspace / relative
            text = re.sub(r"\{\{[^{}\n]+\}\}", "fixture", path.read_text(encoding="utf-8"))
            path.write_text(text, encoding="utf-8")

        requirements = workspace / "requirements.md"
        requirements.write_text(
            requirements.read_text(encoding="utf-8").replace("status: clarifying", "status: approved"),
            encoding="utf-8",
        )
        outline = workspace / "outline" / "outline.md"
        outline.write_text(
            outline.read_text(encoding="utf-8").replace("status: draft", "status: approved", 1),
            encoding="utf-8",
        )
        outline_hash = "sha256:" + hashlib.sha256(outline.read_bytes()).hexdigest()
        outline_review = workspace / "reviews" / "outline.r01.md"
        outline_review.write_text(
            "---\n"
            "schema_version: 2\n"
            "decision: pass\n"
            "mode: scored\n"
            f"target_hash: {outline_hash}\n"
            "hard_gates:\n"
            "  legal: {status: pass, notes: []}\n"
            "  platform_safety: {status: pass, notes: []}\n"
            "  copyright: {status: pass, notes: []}\n"
            "  hard_user_constraints: {status: pass, notes: []}\n"
            "---\n",
            encoding="utf-8",
        )

        contract_hash = "sha256:" + "c" * 64
        packet_ref = build_packet(workspace, {
            "chapter_id": "ch01", "contract_hash": contract_hash,
            "core": {"goal": "fixture", "hard_constraints": []},
            "assigned_roles": ["environment", "dialogue"],
            "lane_modes": {"environment": "prose", "dialogue": "fragments"},
            "prose_owners": {"B01": "environment"},
            "role_beats": {"environment": ["B01"], "dialogue": ["B01"]},
            "beats": {"B01": {"event": "meeting", "roles": {"environment": {}, "dialogue": {}}}}
        }, "packets/ch01/v001")
        packet = workspace / packet_ref["path"]
        packet_manifest, component_hashes = packet_components(workspace, packet_ref["path"])
        packet_hash = "sha256:" + hashlib.sha256(packet.read_bytes()).hexdigest()
        outputs: dict[str, dict[str, str]] = {}
        for role in ("environment", "dialogue"):
            output = workspace / "work" / "ch01" / f"{role}.md"
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(
                "---\n"
                "schema_version: 2\n"
                f"role: {role}\n"
                f"packet_hash: {packet_hash}\n"
                + yaml.safe_dump({"component_hashes": {k: component_hashes[k] for k in packet_manifest["role_dependencies"][role]}})
                +
                f"contract_hash: {contract_hash}\n"
                f"lane_mode: {'prose' if role == 'environment' else 'fragments'}\n"
                "status: validated\n"
                "input_artifacts: {}\n"
                "covered_beats: [B01]\n"
                "---\n",
                encoding="utf-8",
            )
            outputs[role] = {
                "path": output.relative_to(workspace).as_posix(),
                "hash": "sha256:" + hashlib.sha256(output.read_bytes()).hexdigest(),
            }

        state_path = workspace / "state" / "run-state.yaml"
        state = yaml.safe_load(state_path.read_text(encoding="utf-8"))
        state["phase"] = "chapter_integration"
        state["outline"]["status"] = "approved"
        state["outline"]["agent_review_status"] = "pass"
        state["outline"]["user_approval_status"] = "not_required"
        state["current_chapter"].update(
            {
                "id": "ch01",
                "packet_id": "PKT-ch01-v001",
                "packet_version": 1,
                "packet_path": packet_ref["path"],
                "packet_hash": packet_hash,
                "specialist_outputs": outputs,
            }
        )
        state["tasks"] = {
            f"dynamic-roles:ch01:{role}:1:0": {
                "role": role,
                "execution_mode": "custom",
                "contract_hash": contract_hash,
                "packet_hash": packet_hash,
                "component_hashes": {k: component_hashes[k] for k in packet_manifest["role_dependencies"][role]},
                "input_artifacts": {},
                "allowed_writes": [entry["path"]],
                "output_path": entry["path"],
                "output_hash": entry["hash"],
                "target_hash": None,
                "status": "validated",
                "stale_reason": None,
                "attempt": 1,
                "started_at": "2026-09-03T00:00:00Z",
                "completed_at": "2026-09-03T00:00:01Z",
            }
            for role, entry in outputs.items()
        }
        state_path.write_text(yaml.safe_dump(state, allow_unicode=True, sort_keys=False), encoding="utf-8")
        return workspace

    def test_only_packet_selected_roles_are_required(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            workspace = self.make_workspace(tmp)
            proc = run_script("validate_novel.py", str(workspace), "--expect-phase", "chapter_integration")
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertTrue(json.loads(proc.stdout)["ok"])

    def test_stale_or_unselected_writer_output_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            workspace = self.make_workspace(tmp)
            state_path = workspace / "state" / "run-state.yaml"
            state = yaml.safe_load(state_path.read_text(encoding="utf-8"))
            dialogue_path = workspace / state["current_chapter"]["specialist_outputs"]["dialogue"]["path"]
            dialogue_path.write_text(
                dialogue_path.read_text(encoding="utf-8").replace(
                    next(iter(state["tasks"].values()))["component_hashes"]["core"], "d" * 64
                ),
                encoding="utf-8",
            )
            state["current_chapter"]["specialist_outputs"]["dialogue"]["hash"] = (
                "sha256:" + hashlib.sha256(dialogue_path.read_bytes()).hexdigest()
            )
            state["current_chapter"]["specialist_outputs"]["character"] = dict(
                state["current_chapter"]["specialist_outputs"]["dialogue"]
            )
            state_path.write_text(yaml.safe_dump(state, allow_unicode=True, sort_keys=False), encoding="utf-8")
            proc = run_script("validate_novel.py", str(workspace), "--expect-phase", "chapter_integration")
            self.assertNotEqual(proc.returncode, 0)
            errors = json.loads(proc.stdout)["errors"]
            self.assertTrue(any("not selected" in item for item in errors))
            self.assertTrue(any("stale layer component" in item for item in errors))


class CompletionForgeryTests(unittest.TestCase):
    def test_complete_rejects_count_only_manifest_stale_state_and_fake_checkpoint(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            created = run_script(
                "init_novel.py",
                "--slug",
                "forged-complete",
                "--title",
                "伪完成",
                "--root",
                tmp,
                "--planned-chapters",
                "1",
                "--mode",
                "autopilot",
            )
            self.assertEqual(created.returncode, 0, created.stderr)
            workspace = Path(json.loads(created.stdout)["workspace"])
            for relative in ("project.yaml", "requirements.md", "outline/outline.md", "state/run-state.yaml"):
                path = workspace / relative
                text = re.sub(r"\{\{[^{}\n]+\}\}", "fixture", path.read_text(encoding="utf-8"))
                path.write_text(text, encoding="utf-8")
            requirements = workspace / "requirements.md"
            requirements.write_text(
                requirements.read_text(encoding="utf-8").replace("status: clarifying", "status: approved"),
                encoding="utf-8",
            )
            outline = workspace / "outline" / "outline.md"
            outline.write_text(
                outline.read_text(encoding="utf-8").replace("status: draft", "status: approved", 1),
                encoding="utf-8",
            )
            outline_hash = "sha256:" + hashlib.sha256(outline.read_bytes()).hexdigest()
            (workspace / "reviews" / "outline.r01.md").write_text(
                passing_report(outline_hash),
                encoding="utf-8",
            )

            chapter = workspace / "chapters" / "not-a-valid-chapter-id.md"
            chapter.write_text(
                "---\nschema_version: 2\nchapter_id: not-a-valid-chapter-id\nstatus: approved\n---\nforged\n",
                encoding="utf-8",
            )
            chapter_hash = "sha256:" + hashlib.sha256(chapter.read_bytes()).hexdigest()
            chapter_review = workspace / "reviews" / "not-a-valid-chapter-id.r01.md"
            chapter_review.write_text(passing_report(chapter_hash), encoding="utf-8")

            final_manifest = workspace / "final" / "final.yaml"
            final_manifest.write_text(
                yaml.safe_dump(
                    {
                        "schema_version": 2,
                        "manifest_id": "FINAL-forged",
                        "project_id": "novel-forged-complete",
                        "chapters": [{"chapter_id": "other"}],
                        "outline_hash": "sha256:deadbeef",
                        "story_ledger_hash": "sha256:deadbeef",
                        "continuity_ledger_hash": "sha256:deadbeef",
                        "open_blockers": 0,
                        "overdue_hooks": 0,
                        "overdue_payoffs": 0,
                        "unresolved_mandatory_questions": 0,
                        "user_approved_open_endings": [],
                        "last_checkpoint": "CP-NOT-EXIST",
                    },
                    allow_unicode=True,
                    sort_keys=False,
                ),
                encoding="utf-8",
            )
            final_manifest_hash = "sha256:" + hashlib.sha256(final_manifest.read_bytes()).hexdigest()
            final_report = workspace / "reviews" / "final.r01.md"
            final_report.write_text(passing_report(final_manifest_hash), encoding="utf-8")

            state_path = workspace / "state" / "run-state.yaml"
            state = yaml.safe_load(state_path.read_text(encoding="utf-8"))
            state["phase"] = "complete"
            state["outline"]["status"] = "approved"
            state["outline"]["agent_review_status"] = "pass"
            state["outline"]["user_approval_status"] = "not_required"
            state["stale_artifacts"] = ["everything"]
            state["last_committed_checkpoint"] = "CP-NOT-EXIST"
            state["final_review"] = {
                "manifest_path": final_manifest.relative_to(workspace).as_posix(),
                "manifest_hash": final_manifest_hash,
                "report_path": final_report.relative_to(workspace).as_posix(),
                "report_hash": "sha256:" + hashlib.sha256(final_report.read_bytes()).hexdigest(),
            }
            state_path.write_text(yaml.safe_dump(state, allow_unicode=True, sort_keys=False), encoding="utf-8")
            proc = run_script("validate_novel.py", str(workspace), "--expect-phase", "complete")
            self.assertNotEqual(proc.returncode, 0)
            errors = json.loads(proc.stdout)["errors"]
            self.assertTrue(any("invalid canonical chapter_id" in item for item in errors))
            self.assertTrue(any("stale_artifacts to be empty" in item for item in errors))
            self.assertTrue(any("chapter IDs do not match" in item for item in errors))
            self.assertTrue(any("checkpoint must resolve" in item for item in errors))
            self.assertTrue(any("completion event" in item for item in errors))


if __name__ == "__main__":
    unittest.main()
