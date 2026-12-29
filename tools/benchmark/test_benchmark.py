"""Unit tests for the pure parts of the browser memory benchmark.

Run: python -I -m unittest discover -s tools/benchmark -p "test_*.py"
"""

import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import benchcore  # noqa: E402


class MedianTests(unittest.TestCase):
    def test_odd_and_even(self):
        self.assertEqual(benchcore.median([3, 1, 2]), 2)
        self.assertEqual(benchcore.median([4, 1, 3, 2]), 2.5)

    def test_ignores_missing_values(self):
        self.assertEqual(benchcore.median([None, 5, None, 7, 6]), 6)

    def test_empty_is_none(self):
        self.assertIsNone(benchcore.median([]))
        self.assertIsNone(benchcore.median([None]))


class PercentDiffTests(unittest.TestCase):
    def test_less_and_more(self):
        self.assertAlmostEqual(benchcore.percent_diff(80, 100), -20.0)
        self.assertAlmostEqual(benchcore.percent_diff(150, 100), 50.0)

    def test_missing_or_zero_base(self):
        self.assertIsNone(benchcore.percent_diff(None, 100))
        self.assertIsNone(benchcore.percent_diff(10, 0))


class ProcessTreeTests(unittest.TestCase):
    def test_collects_descendants_of_exited_launcher(self):
        # 10 is the launcher, already gone from the snapshot; 11 is its child.
        snapshot = [(11, 10), (12, 11), (13, 11), (14, 12), (20, 1), (21, 20)]
        self.assertEqual(benchcore.descendants(snapshot, {10}), {11, 12, 13, 14})

    def test_includes_live_roots(self):
        snapshot = [(5, 1), (6, 5), (7, 99)]
        self.assertEqual(benchcore.descendants(snapshot, {5}), {5, 6})

    def test_survives_pid_cycles(self):
        snapshot = [(5, 6), (6, 5)]
        self.assertEqual(benchcore.descendants(snapshot, {5}), {5, 6})


class SummaryTests(unittest.TestCase):
    RUNS = [
        {"label": "chrome", "startup_s": 1.0, "tabs": 15, "samples": {
            "settled": {"private_mb": 3000, "working_set_mb": 2500, "processes": 30},
            "late": {"private_mb": 2800, "working_set_mb": 2400, "processes": 29}}},
        {"label": "chrome", "startup_s": 2.0, "tabs": 15, "samples": {
            "settled": {"private_mb": 3200, "working_set_mb": 2700, "processes": 31},
            "late": {"private_mb": 3000, "working_set_mb": 2600, "processes": 30}}},
        {"label": "chrome", "startup_s": 3.0, "tabs": 15, "samples": {
            "settled": {"private_mb": 3100, "working_set_mb": 2600, "processes": 32},
            "late": None}},
        {"label": "trome", "startup_s": 2.0, "tabs": 16, "samples": {
            "settled": {"private_mb": 2480, "working_set_mb": 2600, "processes": 20},
            "late": {"private_mb": 2000, "working_set_mb": 2200, "processes": 19}}},
    ]

    def test_medians_per_label(self):
        summary = benchcore.summarize(self.RUNS)
        chrome = summary["chrome"]
        self.assertEqual(chrome["runs"], 3)
        self.assertEqual(chrome["startup_s"], 2.0)
        self.assertEqual(chrome["settled.private_mb"], 3100)
        self.assertEqual(chrome["late.private_mb"], 2900)
        self.assertEqual(chrome["late.processes"], 29.5)
        self.assertEqual(chrome["tabs"], 15)

    def test_markdown_compares_against_reference(self):
        summary = benchcore.summarize(self.RUNS)
        table = benchcore.render_markdown(summary, reference="chrome")
        lines = table.splitlines()
        self.assertTrue(lines[0].startswith("| Metric |"))
        self.assertIn("chrome", lines[0])
        self.assertIn("trome", lines[0])
        private = next(l for l in lines if l.startswith("| Private, settled"))
        # 2480 vs 3100 MB is 20% less.
        self.assertIn("2480", private)
        self.assertIn("-20.0%", private)

    def test_empty_sample_counts_as_missing(self):
        # A browser that exited before the sample has no processes left.
        runs = [
            {"label": "c", "startup_s": 1, "tabs": None, "samples": {
                "late": {"private_mb": 100, "working_set_mb": 1, "processes": 3}}},
            {"label": "c", "startup_s": 1, "tabs": None, "samples": {
                "late": {"private_mb": 200, "working_set_mb": 1, "processes": 3}}},
            {"label": "c", "startup_s": 1, "tabs": None, "samples": {
                "late": {"private_mb": 0.0, "working_set_mb": 0.0, "processes": 0}}},
        ]
        summary = benchcore.summarize(runs)
        self.assertEqual(summary["c"]["late.private_mb"], 150)
        self.assertEqual(summary["c"]["late.processes"], 3)

    def test_long_sample_rows(self):
        runs = [{"label": "t", "startup_s": 1, "tabs": 1, "samples": {
            "long": {"private_mb": 900, "working_set_mb": 800, "processes": 9}}}]
        summary = benchcore.summarize(runs)
        self.assertEqual(summary["t"]["long.private_mb"], 900)
        self.assertIn("| Private, long |", benchcore.render_markdown(summary, "t"))

    def test_markdown_shows_missing_values(self):
        summary = benchcore.summarize([{"label": "x", "startup_s": None,
                                        "tabs": None, "samples": {}}])
        self.assertIn("n/a", benchcore.render_markdown(summary, reference="x"))

    def test_sentence(self):
        self.assertEqual(
            benchcore.verdict("Trome", "Chrome", -20.04, "private memory"),
            "Trome uses 20.0% less private memory than Chrome.")
        self.assertEqual(
            benchcore.verdict("Trome", "Chrome", 12.5, "private memory"),
            "Trome uses 12.5% more private memory than Chrome.")


class ProcessKindTests(unittest.TestCase):
    def test_firefox(self):
        self.assertEqual(benchcore.process_kind(
            r'C:\T\floorp.exe -no-remote -profile C:\p https://a.test/'), "main")
        self.assertEqual(benchcore.process_kind(
            '"C:\\T\\floorp.exe" -contentproc -parentPid 1 -appDir "C:\\T\\browser" - 4 tab'),
            "tab")
        self.assertEqual(benchcore.process_kind('x -contentproc - 1 gpu'), "gpu")

    def test_chrome(self):
        self.assertEqual(benchcore.process_kind(
            '"chrome.exe" --type=renderer --lang=en'), "renderer")
        self.assertEqual(benchcore.process_kind(
            '"chrome.exe" --type=utility --utility-sub-type=x'), "utility")
        self.assertEqual(benchcore.process_kind('"chrome.exe" --user-data-dir=x'),
                         "main")

    def test_helper_image(self):
        self.assertEqual(benchcore.process_kind(
            r"C:\T\crashhelper.exe 123", "crashhelper.exe"), "crashhelper")
        self.assertEqual(benchcore.process_kind(
            "floorp.exe -contentproc - 4 tab", "floorp.exe"), "tab")

    def test_unknown(self):
        self.assertEqual(benchcore.process_kind(""), "unknown")

    def test_totals_by_kind(self):
        processes = [
            {"kind": "tab", "private_mb": 10.0, "working_set_mb": 20.0},
            {"kind": "tab", "private_mb": 5.5, "working_set_mb": 1.0},
            {"kind": "main", "private_mb": 100.0, "working_set_mb": 50.0},
        ]
        self.assertEqual(benchcore.totals_by_kind(processes), {
            "main": {"count": 1, "private_mb": 100.0, "working_set_mb": 50.0},
            "tab": {"count": 2, "private_mb": 15.5, "working_set_mb": 21.0},
        })


class MozLz4Tests(unittest.TestCase):
    def test_literal_only_block(self):
        payload = b"hello"
        block = bytes([len(payload) << 4]) + payload
        data = b"mozLz40\0" + len(payload).to_bytes(4, "little") + block
        self.assertEqual(benchcore.decode_mozlz4(data), payload)

    def test_overlapping_match(self):
        # Literal "ab", then a match of length 4 + 4 at offset 2 ("abab...").
        block = bytes([(2 << 4) | 4]) + b"ab" + (2).to_bytes(2, "little")
        # Final sequence: one literal "!".
        block += bytes([1 << 4]) + b"!"
        expected = b"ab" + b"abababab" + b"!"
        data = b"mozLz40\0" + len(expected).to_bytes(4, "little") + block
        self.assertEqual(benchcore.decode_mozlz4(data), expected)

    def test_long_literal_length(self):
        payload = b"x" * 300
        # 15 + 255 + 30 = 300
        block = bytes([0xF0, 255, 30]) + payload
        data = b"mozLz40\0" + (300).to_bytes(4, "little") + block
        self.assertEqual(benchcore.decode_mozlz4(data), payload)

    def test_rejects_wrong_magic(self):
        with self.assertRaises(ValueError):
            benchcore.decode_mozlz4(b"notmozlz" + b"\0" * 8)


class SessionTabsTests(unittest.TestCase):
    def test_counts_tabs_and_current_urls(self):
        session = {"windows": [
            {"tabs": [
                {"entries": [{"url": "about:home"}, {"url": "https://a.test/"}],
                 "index": 2},
                {"entries": [{"url": "https://b.test/"}], "index": 1},
            ]},
            {"tabs": [{"entries": [], "index": 0}]},
        ]}
        self.assertEqual(benchcore.session_tab_urls(json.dumps(session)),
                         ["https://a.test/", "https://b.test/", ""])


if __name__ == "__main__":
    unittest.main()
