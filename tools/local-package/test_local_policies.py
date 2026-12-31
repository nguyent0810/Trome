"""Tests for local_policies.py: run with
python -I -m unittest discover -s tools/local-package -p "test_*.py"
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import local_policies  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
BUNDLED = REPO / "static" / "gecko" / "distribution" / "policies.json"


class WithUpdatesDisabledTest(unittest.TestCase):
    def test_keeps_bundled_policies_and_adds_disable_app_update(self):
        bundled = json.loads(BUNDLED.read_text(encoding="utf-8"))
        result = local_policies.with_updates_disabled(bundled)
        self.assertIs(result["policies"]["DisableAppUpdate"], True)
        for name, value in bundled["policies"].items():
            self.assertEqual(result["policies"][name], value, name)
        self.assertIn(
            "uBlock0@raymondhill.net", result["policies"]["ExtensionSettings"]
        )
        self.assertNotIn(
            "DisableAppUpdate", bundled["policies"], "input is not modified"
        )

    def test_overrides_an_explicit_false(self):
        result = local_policies.with_updates_disabled(
            {"policies": {"DisableAppUpdate": False}}
        )
        self.assertIs(result["policies"]["DisableAppUpdate"], True)

    def test_empty_document_gets_a_policies_object(self):
        self.assertEqual(
            local_policies.with_updates_disabled({}),
            {"policies": {"DisableAppUpdate": True}},
        )

    def test_rejects_malformed_documents(self):
        for bad in ([], {"policies": []}, "x"):
            with self.assertRaises(ValueError):
                local_policies.with_updates_disabled(bad)


class DisableUpdatesFileTest(unittest.TestCase):
    def test_rewrites_the_packaged_file_in_place(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "distribution" / "policies.json"
            target.parent.mkdir()
            target.write_text(BUNDLED.read_text(encoding="utf-8"), encoding="utf-8")
            local_policies.disable_updates(target)
            written = json.loads(target.read_text(encoding="utf-8"))
            self.assertIs(written["policies"]["DisableAppUpdate"], True)
            self.assertEqual(
                written["policies"]["RequestedLocales"], ["vi", "en-US"]
            )
            # Running twice changes nothing.
            before = target.read_bytes()
            local_policies.disable_updates(target)
            self.assertEqual(target.read_bytes(), before)

    def test_creates_a_missing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "distribution" / "policies.json"
            local_policies.disable_updates(target)
            self.assertEqual(
                json.loads(target.read_text(encoding="utf-8")),
                {"policies": {"DisableAppUpdate": True}},
            )


class PackagingScriptsTest(unittest.TestCase):
    def test_only_the_local_packager_disables_updates(self):
        local = (Path(__file__).parent / "package-windows.sh").read_text(
            encoding="utf-8"
        )
        self.assertIn("local_policies.py", local)
        self.assertLess(
            local.index("override.sh"),
            local.index("local_policies.py"),
            "runs after override.sh copied the bundled policies",
        )
        self.assertLess(local.index("local_policies.py"), local.index("mach package"))
        for workflow in (REPO / ".github" / "workflows").glob("*.yml"):
            self.assertNotIn(
                "local_policies", workflow.read_text(encoding="utf-8"), workflow.name
            )
        self.assertNotIn(
            "DisableAppUpdate", BUNDLED.read_text(encoding="utf-8"),
            "CI ships the bundled policies unchanged, with updates on",
        )


if __name__ == "__main__":
    unittest.main()
