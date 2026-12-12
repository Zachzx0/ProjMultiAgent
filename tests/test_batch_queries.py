"""Regression coverage for request-local selection across all three handoff tools."""
import json
import unittest
from unittest.mock import patch

import test_exchange


class BatchQueries(unittest.TestCase):
    def setUp(self):
        self.fixture = test_exchange.ExchangeTests()
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.setUp()
        self.project = self.fixture.project

    def write_fixture(self, mod, filename, text):
        path = self.fixture.roots[mod.SKILL] / filename
        path.write_bytes(text.encode("utf-8-sig"))
        return {"path": filename, "sha256": mod.digest(path)}

    def fetch(self, mod, *items):
        request = {"queries": [{"ref": ref, "selector": selector} for ref, selector in items]}
        root = self.fixture.roots[mod.SKILL]
        result = mod.query(root, self.project, request)
        self.assertIsNone(result["next_cursor"])
        return [item["value"] for item in json.loads(result["content_fragment"])]

    def test_mixed_files_preserve_request_order_duplicates_and_universal_newlines(self):
        for mod in test_exchange.MODULES:
            with self.subTest(skill=mod.SKILL):
                data = self.write_fixture(mod, "nested.json", '{"a/b": [42, null]}')
                doc = self.write_fixture(mod, "notes.md", "<!-- id:S1 -->\r\n一\r二\r\n<!-- id:S2 -->\n三")
                config = self.write_fixture(mod, "config.yaml", "p: first\nq: second\n")

                with patch.object(mod, "_select_document", wraps=mod._select_document) as parse:
                    actual = self.fetch(mod, (data, "/a~1b/1"), (doc, "lines:2-3"), (config, "/q"),
                                        (data, "/a~1b/0"), (doc, "anchor:S1"), (config, "/p"),
                                        (doc, "anchor:S2"), (data, "/a~1b/0"))

                self.assertEqual(actual, [None, "一\n二", "second", 42, "一\n二", "first", "三", 42])
                self.assertEqual(parse.call_count, 2)

    def test_jsonl_scan_once_even_with_duplicate_ids_and_overlapping_fields(self):
        rows = [{"id": "X", "symbol": "X"}, {"id": "Y", "symbol": "X"}, {"source_path": "X"}]
        lines = [json.dumps(row) for row in rows]

        for mod in test_exchange.MODULES:
            with self.subTest(skill=mod.SKILL):
                ref = self.write_fixture(mod, "index.jsonl", "\r\n".join(lines))
                with patch.object(mod, "_select_jsonl", wraps=mod._select_jsonl) as scan:
                    actual = self.fetch(mod, (ref, "id:X"), (ref, "id:Y"), (ref, "lines:1-1"), (ref, "id:X"))

                self.assertEqual(actual, [rows, [rows[1]], lines[0], rows])
                self.assertEqual(scan.call_count, 1)
                with self.assertRaisesRegex(mod.ExchangeError, "selector not found"):
                    self.fetch(mod, (ref, "id:X"), (ref, "id:missing"))

    def test_same_name_different_hash_and_traversal_cannot_reuse_a_verified_ref(self):
        for mod in test_exchange.MODULES:
            with self.subTest(skill=mod.SKILL):
                ref = self.fixture.local_ref(mod)
                first = (ref, "/steps/S01")
                with self.assertRaisesRegex(mod.ExchangeError, "hash_mismatch"):
                    self.fetch(mod, first, ({**ref, "sha256": "0" * 64}, "/large"))

                with self.assertRaisesRegex(mod.ExchangeError, "path_escape"):
                    self.fetch(mod, first, ({**ref, "path": "../artifact.json"}, "/large"))

    def test_cursor_revalidates_bytes_on_every_page(self):
        for mod in test_exchange.MODULES:
            with self.subTest(skill=mod.SKILL):
                root = self.fixture.roots[mod.SKILL]
                ref = self.fixture.local_ref(mod)
                queries = [{"ref": ref, "selector": selector} for selector in ["/large", "/steps/S01"]]
                first = mod.query(root, self.project, {"queries": queries})
                cursor = first["next_cursor"]
                self.assertIsNotNone(cursor)

                next_page = {"queries": queries, "cursor": cursor}
                with self.assertRaisesRegex(mod.ExchangeError, "cursor input mismatch"):
                    mod.query(root, self.project, {**next_page, "queries": queries[::-1]})

                path = root / ref["path"]
                path.write_bytes(path.read_bytes().replace(b"bounded", b"changed"))
                with self.assertRaisesRegex(mod.ExchangeError, "hash_mismatch"):
                    mod.query(root, self.project, next_page)

    def register_grants(self, source, target):
        root = self.fixture.roots[target.SKILL]
        accepted = self.fixture.intake(source, target)
        accepted["inputs"][0]["selectors"].append("/steps")
        relative = "state/inbound-calls/call1.json"
        (root / relative).write_text(json.dumps(accepted), encoding="utf-8")

        state_path = root / "state/exchange.json"
        state = target.read(state_path)
        state["inputs"] = [{"path": relative, "sha256": target.digest(root / relative)}]
        state_path.write_text(json.dumps(state), encoding="utf-8")
        return state_path

    def test_external_grants_apply_per_selector_and_do_not_survive_revocation(self):
        modules = test_exchange.MODULES
        for source, target in zip(modules, modules[1:] + modules[:1]):
            with self.subTest(skill=target.SKILL):
                state_path = self.register_grants(source, target)
                ref = self.fixture.ext_ref(source)
                first = (ref, "/steps/S01")
                second = ({**ref, "selectors": ["/steps"]}, "/steps")
                with patch.object(target, "_select_verified", wraps=target._select_verified) as load:
                    actual = self.fetch(target, first, second)

                self.assertEqual(actual, ["bounded evidence", {"S01": "bounded evidence"}])
                self.assertEqual(load.call_count, 1)
                with self.assertRaisesRegex(target.ExchangeError, "outside external read grant"):
                    self.fetch(target, first, (ref, "/steps"))

                with self.assertRaisesRegex(target.ExchangeError, "no registered intake grant"):
                    self.fetch(target, first, ({**ref, "selectors": ["/large"]}, "/large"))

                state_path.write_text('{"inputs":[]}', encoding="utf-8")
                with self.assertRaisesRegex(target.ExchangeError, "no registered intake grant"):
                    self.fetch(target, first, second)


if __name__ == "__main__":
    unittest.main()
