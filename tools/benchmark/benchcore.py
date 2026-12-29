"""Pure calculations for the browser benchmark: no processes, no I/O.

Kept separate from bench.py so the numbers in RESULTS.md come from tested code.
"""

import json
from statistics import median as _median

# Metrics reported per run, in table order: (key, label, unit).
METRICS = [
    ("startup_s", "Startup to titled window", "s"),
    ("settled.private_mb", "Private, settled", "MB"),
    ("settled.working_set_mb", "Working set, settled", "MB"),
    ("settled.processes", "Processes, settled", ""),
    ("late.private_mb", "Private, +5 min", "MB"),
    ("late.working_set_mb", "Working set, +5 min", "MB"),
    ("late.processes", "Processes, +5 min", ""),
    ("long.private_mb", "Private, long", "MB"),
    ("long.working_set_mb", "Working set, long", "MB"),
    ("long.processes", "Processes, long", ""),
    ("tabs", "Tabs seen", ""),
]


def median(values):
    """Median of the values that are not None; None when there are none."""
    present = [v for v in values if v is not None]
    return _median(present) if present else None


def percent_diff(value, reference):
    """How much bigger value is than reference, in percent."""
    if value is None or not reference:
        return None
    return (value - reference) / reference * 100.0


def descendants(snapshot, roots):
    """PIDs of roots and all their descendants.

    snapshot is an iterable of (pid, parent_pid). Roots may already have
    exited (a launcher process); their children are still found through the
    recorded parent PID.
    """
    children = {}
    alive = set()
    for pid, parent in snapshot:
        alive.add(pid)
        children.setdefault(parent, []).append(pid)
    found = set()
    stack = list(roots)
    while stack:
        pid = stack.pop()
        for child in children.get(pid, []):
            if child not in found:
                found.add(child)
                stack.append(child)
    return found | (set(roots) & alive)


def _metric(run, key):
    if "." not in key:
        return run.get(key)
    sample, field = key.split(".", 1)
    data = (run.get("samples") or {}).get(sample)
    # No processes means the browser had already exited: no measurement.
    if not data or not data.get("processes"):
        return None
    return data.get(field)


def summarize(runs):
    """Median of every metric per run label, plus the run count."""
    labels = []
    for run in runs:
        if run["label"] not in labels:
            labels.append(run["label"])
    summary = {}
    for label in labels:
        group = [r for r in runs if r["label"] == label]
        row = {"runs": len(group)}
        for key, _, _ in METRICS:
            row[key] = median(_metric(r, key) for r in group)
        summary[label] = row
    return summary


def _fmt(value, unit):
    if value is None:
        return "n/a"
    if unit == "s":
        return f"{value:.2f} s"
    if unit == "MB":
        return f"{value:.0f} MB"
    return f"{value:g}"


def render_markdown(summary, reference):
    """Markdown table: one column per label, with % change vs reference."""
    labels = list(summary)
    header = "| Metric | " + " | ".join(
        f"{label} (n={summary[label]['runs']})" for label in labels) + " |"
    lines = [header, "|---" * (len(labels) + 1) + "|"]
    for key, name, unit in METRICS:
        cells = []
        for label in labels:
            value = summary[label][key]
            cell = _fmt(value, unit)
            diff = percent_diff(value, summary[reference][key])
            if label != reference and diff is not None:
                cell += f" ({diff:+.1f}%)"
            cells.append(cell)
        lines.append(f"| {name} | " + " | ".join(cells) + " |")
    return "\n".join(lines) + "\n"


def verdict(subject, other, diff, what):
    """One honest sentence such as 'Trome uses 20.0% less RAM than Chrome.'"""
    word = "less" if diff < 0 else "more"
    return f"{subject} uses {abs(diff):.1f}% {word} {what} than {other}."


def _lz4_block(src, size):
    out = bytearray()
    i = 0
    n = len(src)
    while i < n:
        token = src[i]
        i += 1
        length = token >> 4
        if length == 15:
            while True:
                extra = src[i]
                i += 1
                length += extra
                if extra != 255:
                    break
        out += src[i:i + length]
        i += length
        if i >= n:
            break
        offset = src[i] | (src[i + 1] << 8)
        i += 2
        if offset == 0 or offset > len(out):
            raise ValueError("corrupt lz4 block")
        length = token & 0x0F
        if length == 15:
            while True:
                extra = src[i]
                i += 1
                length += extra
                if extra != 255:
                    break
        length += 4
        start = len(out) - offset
        for k in range(length):
            out.append(out[start + k])
    if len(out) != size:
        raise ValueError(f"lz4 size mismatch: {len(out)} != {size}")
    return bytes(out)


def decode_mozlz4(data):
    """Decode Firefox's mozLz4 container (sessionstore .jsonlz4 files)."""
    if data[:8] != b"mozLz40\0":
        raise ValueError("not a mozLz4 file")
    size = int.from_bytes(data[8:12], "little")
    return _lz4_block(data[12:], size)


def session_tab_urls(text):
    """Current URL of every tab in a Firefox session store JSON document."""
    urls = []
    for window in json.loads(text).get("windows", []):
        for tab in window.get("tabs", []):
            entries = tab.get("entries") or []
            index = tab.get("index") or len(entries)
            urls.append(entries[index - 1].get("url", "") if entries else "")
    return urls


def process_kind(command_line, image=""):
    """Process role from its command line: main, tab, gpu, renderer, ...

    Helper executables (Gecko's crashhelper.exe) are named after the image.
    """
    stem = image.lower().rsplit(".", 1)[0]
    if stem and stem not in ("floorp", "firefox", "chrome"):
        return stem
    if not command_line:
        return "unknown"
    if "-contentproc" in command_line:
        # Gecko children end with "- <index> <type>".
        return command_line.split()[-1]
    for token in command_line.split():
        if token.startswith("--type="):
            return token.split("=", 1)[1]
    return "main"


def totals_by_kind(processes):
    """Count and memory sums per process kind, sorted by kind."""
    totals = {}
    for proc in processes:
        row = totals.setdefault(proc["kind"], {
            "count": 0, "private_mb": 0.0, "working_set_mb": 0.0})
        row["count"] += 1
        row["private_mb"] = round(row["private_mb"] + proc["private_mb"], 1)
        row["working_set_mb"] = round(
            row["working_set_mb"] + proc["working_set_mb"], 1)
    return dict(sorted(totals.items()))
