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
        summary = benchcore.summarize([
            {"label": "x", "startup_s": None, "tabs": None, "samples": {}},
            {"label": "y", "startup_s": 1.0, "tabs": None, "samples": {}}])
        table = benchcore.render_markdown(summary, reference="y")
        startup = next(l for l in table.splitlines()
                       if l.startswith("| Startup to titled window"))
        self.assertIn("n/a", startup)

    def test_markdown_omits_metrics_no_run_measured(self):
        summary = benchcore.summarize([{"label": "x", "startup_s": 1.0,
                                        "tabs": None, "samples": {}}])
        table = benchcore.render_markdown(summary, reference="x")
        self.assertNotIn("Private, 30 min", table)
        self.assertNotIn("Tabs seen", table)

    def test_round4_milestones_cpu_and_startup_rows(self):
        runs = [{"label": "t", "startup_s": 1.2, "startup_visible_s": 0.4,
                 "ready_s": 2.5, "startup_warm_s": 0.9,
                 "startup_warm_visible_s": 0.3, "ready_warm_s": 1.1, "cpu_idle_s": 12.5,
                 "tabs": 8, "samples": {
                     "m10": {"private_mb": 2000, "working_set_mb": 2100,
                             "processes": 20, "explicit_mb": 1500},
                     "m30": {"private_mb": 1800, "working_set_mb": 1900,
                             "processes": 18, "explicit_mb": 1300,
                             "resident_unique_mb": 1700}}}]
        summary = benchcore.summarize(runs)
        table = benchcore.render_markdown(summary, "t")
        for row in ("| Startup to first visible window | 0.40 s |",
                    "| Startup to browser ready | 2.50 s |",
                    "| Warm startup to titled window | 0.90 s |",
                    "| Warm startup to first visible window | 0.30 s |",
                    "| Warm startup to browser ready | 1.10 s |",
                    "| Private, 10 min | 2000 MB |",
                    "| Private, 30 min | 1800 MB |",
                    "| about:memory explicit, 30 min | 1300 MB |",
                    "| about:memory resident-unique, 30 min | 1700 MB |",
                    "| CPU seconds in 5 quiet minutes | 12.5 |"):
            self.assertIn(row, table)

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


MiB = 1024 * 1024


def report(process, path, amount_mb, kind=1, units=0):
    return {"process": process, "path": path, "kind": kind, "units": units,
            "amount": int(amount_mb * MiB), "description": ""}


class MemoryReportTests(unittest.TestCase):
    """about:memory dumps (memory-report.json.gz), summarized per process."""

    def dump(self):
        main = "Main Process (pid 100)"
        fb = "webIsolated=https://facebook.com (pid 200)"
        return {"version": 1, "hasMozMallocUsableSize": True, "reports": [
            report(main, "explicit/js-non-window/runtime", 30),
            report(main, "explicit/js-non-window/zones", 10),
            report(main, "explicit/images/content", 5, kind=0),
            report(main, "heap-allocated", 60, kind=2),
            report(main, "resident-unique", 150, kind=2),
            report(main, "js-main-runtime-gc-heap-committed/used", 99, kind=2),
            report(main, "page-faults-hard", 7, kind=2, units=2),
            report(fb, "explicit/window-objects/top(facebook)", 40),
            report(fb, "heap-allocated", 40, kind=2),
            report(fb, "resident-unique", 70, kind=2),
            report("GPU (pid 300)", "explicit/heap-overhead/bin-unused", 2),
            report("GPU (pid 300)", "heap-allocated", 12, kind=2),
            report("GPU (pid 300)", "resident-unique", 90, kind=2),
        ]}

    def test_explicit_includes_computed_heap_unclassified(self):
        procs = benchcore.memory_report_summary(self.dump())["processes"]
        main = procs["Main Process (pid 100)"]
        # heap-unclassified = heap-allocated 60 - explicit heap reports 40.
        self.assertEqual(main["heap_unclassified_mb"], 20.0)
        # explicit = 30 + 10 + 5 (non-heap) + 20 unclassified.
        self.assertEqual(main["explicit_mb"], 65.0)
        self.assertEqual(main["resident_unique_mb"], 150.0)
        self.assertEqual(main["role"], "main")
        self.assertEqual(main["top"]["js-non-window"], 40.0)
        self.assertEqual(main["top"]["heap-unclassified"], 20.0)

    def test_roles_and_role_totals(self):
        summary = benchcore.memory_report_summary(self.dump())
        procs = summary["processes"]
        self.assertEqual(procs["webIsolated=https://facebook.com (pid 200)"]["role"],
                         "webIsolated")
        self.assertEqual(procs["GPU (pid 300)"]["role"], "gpu")
        gpu = summary["by_role"]["gpu"]
        self.assertEqual(gpu, {"count": 1, "explicit_mb": 12.0,
                               "resident_unique_mb": 90.0})
        self.assertEqual(summary["total"]["explicit_mb"], 65.0 + 40.0 + 12.0)
        self.assertEqual(summary["total"]["resident_unique_mb"], 310.0)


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


class CpuDeltaTests(unittest.TestCase):
    """CPU seconds used by a process tree between two snapshots.

    Snapshots map pid -> (creation_time, cpu_seconds); the creation time
    guards against a pid being reused by a new process.
    """

    def test_sums_growth_of_surviving_processes(self):
        start = {1: (10, 5.0), 2: (11, 1.0)}
        end = {1: (10, 6.5), 2: (11, 1.25)}
        self.assertEqual(benchcore.cpu_delta(start, end),
                         {"cpu_s": 1.75, "new": 0, "exited": 0})

    def test_new_process_counts_fully_and_exited_is_reported(self):
        start = {1: (10, 5.0), 3: (12, 9.0)}
        end = {1: (10, 5.5), 4: (20, 0.75)}
        self.assertEqual(benchcore.cpu_delta(start, end),
                         {"cpu_s": 1.25, "new": 1, "exited": 1})

    def test_reused_pid_is_a_new_process(self):
        start = {1: (10, 5.0)}
        end = {1: (99, 0.5)}
        self.assertEqual(benchcore.cpu_delta(start, end),
                         {"cpu_s": 0.5, "new": 1, "exited": 1})


class UserJsTests(unittest.TestCase):
    def test_renders_prefs_as_user_pref_lines(self):
        text = benchcore.user_js({
            "marionette.port": 2929,
            "remote.prefs.recommended": False,
            "floorp.panelSidebar.openedPanels": '["social-zalo"]',
        })
        self.assertEqual(text.splitlines(), [
            'user_pref("marionette.port", 2929);',
            'user_pref("remote.prefs.recommended", false);',
            'user_pref("floorp.panelSidebar.openedPanels", "[\\"social-zalo\\"]");',
        ])

    def test_merges_with_an_existing_user_js(self):
        text = benchcore.user_js({"a.b": True}, base='user_pref("x", 1);\n')
        self.assertEqual(text, 'user_pref("x", 1);\nuser_pref("a.b", true);\n')


class SampleScheduleTests(unittest.TestCase):
    def test_parses_and_orders_by_time(self):
        self.assertEqual(benchcore.parse_samples("m30:1800, settled:90,m10:600"),
                         [("settled", 90), ("m10", 600), ("m30", 1800)])

    def test_rejects_bad_entries(self):
        for bad in ("m10", "m10:abc", "m10:-5", "a:1,a:2", ""):
            with self.assertRaises(ValueError):
                benchcore.parse_samples(bad)


class MarionettePortTests(unittest.TestCase):
    def test_free_port_is_bindable_on_loopback(self):
        import socket
        port = benchcore.free_port()
        self.assertTrue(1024 <= port <= 65535)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", port))

    def test_session_belongs_only_to_our_process_tree(self):
        self.assertTrue(benchcore.session_belongs(42, {7, 42}))
        self.assertFalse(benchcore.session_belongs(99, {7, 42}))
        self.assertFalse(benchcore.session_belongs(None, {7, 42}))


class RunOrderTests(unittest.TestCase):
    def test_alternates_browser_order_each_run(self):
        self.assertEqual(benchcore.run_order(["trome", "chrome"], 1), ["trome", "chrome"])
        self.assertEqual(benchcore.run_order(["trome", "chrome"], 2), ["chrome", "trome"])
        self.assertEqual(benchcore.run_order(["a", "b", "c"], 3), ["a", "b", "c"])
