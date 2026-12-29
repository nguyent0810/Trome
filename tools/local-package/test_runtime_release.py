"""Tests for runtime_release.py: run with
python -I -m unittest discover -s tools/local-package -p "test_*.py"
"""

import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import runtime_release  # noqa: E402

SHA = "75ca0d64d57bf2797f074686ed0eb4e01feff348"
OTHER_SHA = "269393119c0000000000000000000000000000aa"
ASSET = "floorp-windows-x86_64-moz-artifact.zip"


def release(number, digest="sha256:" + "ab" * 32, prerelease=False, assets=None):
    return {
        "tag_name": f"daily-{number}",
        "prerelease": prerelease,
        "draft": False,
        "assets": assets if assets is not None else [
            {"name": ASSET, "digest": digest,
             "browser_download_url": f"https://example.invalid/daily-{number}/{ASSET}"}],
    }


def run(number, title="Daily Runtime Build  [PGO]  ", conclusion="success", sha=SHA):
    return {"run_number": number, "display_title": title,
            "conclusion": conclusion, "head_sha": sha}


class SelectReleaseTest(unittest.TestCase):
    def test_picks_newest_successful_pgo_build_of_the_runtime_source(self):
        # Real history: 1260 PGO, 1246 PGO, 1237 a non-PGO dispatch that was
        # still published as a normal release.
        releases = [release(1260, "sha256:" + "12" * 32), release(1246), release(1237)]
        runs = [run(1260), run(1246), run(1237, "Daily Runtime Build   ", sha=OTHER_SHA)]
        chosen = runtime_release.select_release(releases, runs, SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1260")
        self.assertEqual(chosen["sha256"], "12" * 32)
        self.assertEqual(chosen["url"],
                         f"https://example.invalid/daily-1260/{ASSET}")

    def test_skips_a_newer_release_built_without_pgo(self):
        releases = [release(1237), release(1236)]
        runs = [run(1237, "Daily Runtime Build   "), run(1236)]
        chosen = runtime_release.select_release(releases, runs, SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1236")

    def test_skips_builds_of_other_runtime_sources(self):
        releases = [release(1270), release(1260)]
        runs = [run(1270, sha=OTHER_SHA), run(1260)]
        chosen = runtime_release.select_release(releases, runs, SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1260")

    def test_skips_debug_prereleases_failed_runs_and_missing_assets(self):
        releases = [
            release(1280, prerelease=True),
            release(1279),
            release(1278, assets=[]),
            release(1260),
        ]
        runs = [run(1280), run(1279, conclusion="failure"), run(1278), run(1260)]
        chosen = runtime_release.select_release(releases, runs, SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1260")

    def test_skips_a_release_whose_run_is_unknown(self):
        releases = [release(1300), release(1260)]
        chosen = runtime_release.select_release(releases, [run(1260)], SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1260")

    def test_none_when_nothing_matches(self):
        releases = [release(1237)]
        runs = [run(1237, "Daily Runtime Build   ")]
        self.assertIsNone(runtime_release.select_release(releases, runs, SHA, ASSET))


class DigestAndCommitTest(unittest.TestCase):
    def test_rejects_a_digest_that_is_not_64_hex(self):
        releases = [release(1270, "sha256:1234"), release(1260, "sha256:" + "ab" * 32)]
        chosen = runtime_release.select_release(releases, [run(1270), run(1260)], SHA, ASSET)
        self.assertEqual(chosen["tag"], "daily-1260")

    def test_any_commit_when_no_sha_is_given_reports_the_commit(self):
        releases = [release(1270), release(1260)]
        runs = [run(1270, sha=OTHER_SHA), run(1260)]
        chosen = runtime_release.select_release(releases, runs, None, ASSET)
        self.assertEqual((chosen["tag"], chosen["commit"]), ("daily-1270", OTHER_SHA))


class ShellAssignmentsTest(unittest.TestCase):
    def test_quoted_lf_only_lines(self):
        text = runtime_release.shell_assignments({
            "tag": "daily-1260", "sha256": "ab" * 32,
            "url": "https://x.invalid/a b'c", "commit": SHA})
        self.assertNotIn("\r", text)
        self.assertEqual(text.split("\n"), [
            "RUNTIME_TAG=daily-1260",
            "RUNTIME_SHA256=" + "ab" * 32,
            "RUNTIME_URL='https://x.invalid/a b'\"'\"'c'",
            "RUNTIME_COMMIT=" + SHA,
            "",
        ])


class MainTest(unittest.TestCase):
    def fetch(self, releases, runs):
        def get(path):
            return releases if "/releases" in path else {"workflow_runs": runs}
        return get

    def test_no_match_exits_1_with_a_hint_and_prints_nothing(self):
        out, err = io.StringIO(), io.StringIO()
        code = runtime_release.main(
            ["--sha", SHA, "--asset", ASSET],
            get=self.fetch([release(1270)], [run(1270, sha=OTHER_SHA)]),
            stdout=out, stderr=err)
        self.assertEqual(code, 1)
        self.assertEqual(out.getvalue(), "")
        self.assertIn("daily-1270", err.getvalue())
        self.assertIn(OTHER_SHA, err.getvalue())

    def test_match_prints_assignments(self):
        out = io.StringIO()
        code = runtime_release.main(["--sha", SHA, "--asset", ASSET],
                                    get=self.fetch([release(1260)], [run(1260)]),
                                    stdout=out, stderr=io.StringIO())
        self.assertEqual(code, 0)
        self.assertIn("RUNTIME_TAG=daily-1260\n", out.getvalue())


if __name__ == "__main__":
    unittest.main()
