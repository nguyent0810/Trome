"""Trome vs Chrome memory/startup benchmark (Windows, Python stdlib only).

Usage (from the repository root):
  python -I tools/benchmark/bench.py --runs 3 --out <dir>
See README.md for what is measured and how.
"""

import argparse
import datetime
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))

import benchcore  # noqa: E402
import winproc  # noqa: E402

SOCIAL_URLS = [
    "https://www.messenger.com/",
    "https://chat.zalo.me/",
    "https://web.whatsapp.com/",
    "https://www.facebook.com/",
    "https://mail.google.com/",
    "https://app.slack.com/",
    "https://web.telegram.org/",
]
POPULAR_URLS = [
    "https://www.youtube.com/",
    "https://vnexpress.net/",
    "https://www.wikipedia.org/",
    "https://github.com/",
    "https://www.google.com/maps",
    "https://shopee.vn/",
    "https://tiki.vn/",
    "https://www.reddit.com/",
]
URLS = SOCIAL_URLS + POPULAR_URLS

DEFAULT_TROME = Path(r"C:\Users\Admin\Apps\Trome\floorp.exe")
DEFAULT_CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
CHROME_DEVTOOLS_PORT = 9333
MB = 1024 * 1024


def log(message):
    stamp = datetime.datetime.now().strftime("%H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


def trome_version(exe):
    ini = exe.parent / "application.ini"
    for line in ini.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("Version="):
            return line.split("=", 1)[1].strip()
    return "unknown"


def chrome_version(exe):
    versions = [p.name for p in exe.parent.iterdir()
                if p.is_dir() and p.name[:1].isdigit()]
    return max(versions) if versions else "unknown"


def without_ublock_copy(trome_exe, work):
    """Copy of the Trome install without distribution/policies.json.

    Same binaries and omni.ja; only the policy that installs uBlock Origin is
    missing, which is the fairest way to compare against an extension-free
    Chrome without touching the installed copy.
    """
    target = work / "trome-no-ublock"
    ini = "application.ini"
    stale = not (target / ini).exists() or (
        (target / ini).read_bytes() != (trome_exe.parent / ini).read_bytes())
    if stale:
        shutil.rmtree(target, ignore_errors=True)
        log(f"copying {trome_exe.parent} -> {target}")
        shutil.copytree(trome_exe.parent, target, dirs_exist_ok=True)
    policies = target / "distribution" / "policies.json"
    if policies.exists():
        policies.unlink()
    return target / trome_exe.name


def browser_args(kind, exe, profile, verify):
    if kind == "firefox":
        return [str(exe), "-no-remote", "-profile", str(profile), *URLS]
    args = [str(exe), f"--user-data-dir={profile}", "--no-first-run",
            "--no-default-browser-check"]
    if verify:
        args.append(f"--remote-debugging-port={CHROME_DEVTOOLS_PORT}")
    return args + URLS


def tree(roots):
    entries = winproc.snapshot()
    return benchcore.descendants([(pid, ppid) for pid, ppid, _ in entries], roots)


def sample(roots, exe_dir):
    """Sum private bytes and working set over the browser's process tree."""
    total_private = total_ws = 0
    processes = []
    for pid in sorted(tree(roots)):
        info = winproc.memory(pid)
        if info is None:
            continue
        private, ws, path = info
        # Only the browser's own executables (skips e.g. WerFault children).
        if path and not path.lower().startswith(str(exe_dir).lower()):
            continue
        total_private += private
        total_ws += ws
        processes.append({"pid": pid, "image": Path(path).name,
                          "kind": benchcore.process_kind(
                              winproc.command_line(pid), Path(path).name),
                          "private_mb": round(private / MB, 1),
                          "working_set_mb": round(ws / MB, 1)})
    total, available = winproc.system_memory()
    return {
        "private_mb": round(total_private / MB, 1),
        "working_set_mb": round(total_ws / MB, 1),
        "processes": len(processes),
        "by_kind": benchcore.totals_by_kind(processes),
        "system_available_mb": round(available / MB),
        "system_total_mb": round(total / MB),
        "input_idle_s": winproc.input_idle_seconds(),
        "per_process": processes,
    }


def firefox_tabs(profile):
    path = profile / "sessionstore-backups" / "recovery.jsonlz4"
    try:
        text = benchcore.decode_mozlz4(path.read_bytes()).decode("utf-8")
    except (OSError, ValueError):
        return None
    return benchcore.session_tab_urls(text)


def chrome_tabs():
    url = f"http://127.0.0.1:{CHROME_DEVTOOLS_PORT}/json/list"
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            pages = json.load(response)
    except OSError:
        return None
    return [p.get("url", "") for p in pages if p.get("type") == "page"]


def close_browser(roots, timeout=45):
    pids = tree(roots)
    for hwnd, _, _ in winproc.visible_titled_windows(pids):
        winproc.post_close(hwnd)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not tree(roots):
            return "closed"
        time.sleep(0.5)
    for pid in tree(roots):
        winproc.terminate(pid)
    time.sleep(2)
    return "terminated"


def remove_dir(path):
    for _ in range(10):
        try:
            shutil.rmtree(path)
            return
        except FileNotFoundError:
            return
        except OSError:
            time.sleep(1)
    log(f"could not remove {path}")


def run_once(browser, index, args):
    profile = Path(tempfile.mkdtemp(prefix=f"bench-{browser['label']}-",
                                    dir=args.work))
    if browser.get("user_js"):
        shutil.copyfile(browser["user_js"], profile / "user.js")
    cmd = browser_args(browser["kind"], browser["exe"], profile, args.verify)
    log(f"{browser['label']} run {index}: starting")
    t0 = time.perf_counter()
    # Gecko writes a lot of console logging; keep the harness output readable.
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)
    roots = {proc.pid}
    startup = None
    title = None
    while time.perf_counter() - t0 < 60:
        windows = winproc.visible_titled_windows(tree(roots))
        if windows:
            startup = time.perf_counter() - t0
            title = windows[0][2]
            break
        time.sleep(0.05)
    log(f"  titled window after {startup}")

    result = {"label": browser["label"], "run": index,
              "startup_s": round(startup, 3) if startup else None,
              "first_title": title, "samples": {}, "tabs": None}

    def wait_until(seconds):
        remaining = seconds - (time.perf_counter() - t0)
        if remaining > 0:
            time.sleep(remaining)

    wait_until(args.settle)
    result["samples"]["settled"] = sample(roots, browser["exe"].parent)
    tab_urls = (firefox_tabs(profile) if browser["kind"] == "firefox"
                else chrome_tabs() if args.verify else None)
    if tab_urls is not None:
        result["tabs"] = len(tab_urls)
        result["tab_urls"] = tab_urls
    log(f"  settled: {result['samples']['settled']['private_mb']} MB private, "
        f"{result['samples']['settled']['processes']} processes, "
        f"tabs={result['tabs']}")

    if args.late:
        wait_until(args.settle + args.late)
        result["samples"]["late"] = sample(roots, browser["exe"].parent)
        log(f"  +{args.late}s: {result['samples']['late']['private_mb']} MB private")

    if args.long:
        wait_until(args.long)
        result["samples"]["long"] = sample(roots, browser["exe"].parent)
        log(f"  at {args.long}s: {result['samples']['long']['private_mb']} MB private")

    result["close"] = close_browser(roots)
    remove_dir(profile)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--settle", type=int, default=90,
                        help="seconds after launch for the settled sample")
    parser.add_argument("--late", type=int, default=300,
                        help="seconds after the settled sample for the late one")
    parser.add_argument("--long", type=int, default=0,
                        help="optional third sample, seconds after launch "
                             "(e.g. 750 to see 10-minute tab unloading)")
    parser.add_argument("--pause", type=int, default=15,
                        help="seconds to idle between runs")
    parser.add_argument("--browsers", default="trome,chrome",
                        help="comma list of trome, trome-no-ublock, trome-userjs, chrome")
    parser.add_argument("--trome", type=Path, default=DEFAULT_TROME)
    parser.add_argument("--chrome", type=Path, default=DEFAULT_CHROME)
    parser.add_argument("--user-js", type=Path,
                        help="prefs file copied as user.js for 'trome-userjs'")
    parser.add_argument("--work", type=Path,
                        default=Path(tempfile.gettempdir()) / "trome-bench")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--tag", default="", help="free text stored in the JSON")
    parser.add_argument("--verify", action="store_true",
                        help="also read Chrome's tab list via its DevTools port")
    parser.add_argument("--rerender", action="store_true",
                        help="only rebuild results.md from --out/results.json")
    args = parser.parse_args()
    if args.rerender:
        rerender(args.out)
        return
    args.work.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)

    available = {
        "trome": {"label": "trome", "kind": "firefox", "exe": args.trome},
        "chrome": {"label": "chrome", "kind": "chromium", "exe": args.chrome},
    }
    wanted = [name.strip() for name in args.browsers.split(",") if name.strip()]
    if "trome-no-ublock" in wanted:
        available["trome-no-ublock"] = {
            "label": "trome-no-ublock", "kind": "firefox",
            "exe": without_ublock_copy(args.trome, args.work)}
    if "trome-userjs" in wanted:
        if not args.user_js:
            parser.error("trome-userjs needs --user-js")
        available["trome-userjs"] = {
            "label": "trome-userjs", "kind": "firefox", "exe": args.trome,
            "user_js": args.user_js}
        meta_user_js = args.user_js.read_text(encoding="utf-8")
    else:
        meta_user_js = None
    browsers = [available[name] for name in wanted]

    total, _ = winproc.system_memory()
    meta = {
        "tag": args.tag,
        "started": datetime.datetime.now().isoformat(timespec="seconds"),
        "machine": {"cpu": platform.processor(), "ram_mb": round(total / MB),
                    "windows": platform.version()},
        "versions": {"trome": trome_version(args.trome),
                     "chrome": chrome_version(args.chrome)},
        "user_js": meta_user_js,
        "settle_s": args.settle, "late_s": args.late, "long_s": args.long, "urls": URLS,
    }
    runs = []
    if args.runs < 1:
        parser.error("--runs must be at least 1")
    for index in range(1, args.runs + 1):
        for browser in browsers:  # interleaved to spread background noise
            runs.append(run_once(browser, index, args))
            table = write_report(args.out, meta, runs)
            time.sleep(args.pause)

    print(table)


def write_report(out, meta, runs):
    """Write results.json and results.md; return the Markdown table."""
    summary = benchcore.summarize(runs)
    (out / "results.json").write_text(json.dumps(
        {"meta": meta, "summary": summary, "runs": runs}, indent=1),
        encoding="utf-8")
    reference = "chrome" if "chrome" in summary else next(iter(summary))
    table = benchcore.render_markdown(summary, reference=reference)
    (out / "results.md").write_text(
        f"Run {meta['started']} {meta['tag']}\n\n{table}", encoding="utf-8")
    return table


def rerender(out):
    data = json.loads((out / "results.json").read_text(encoding="utf-8"))
    print(write_report(out, data["meta"], data["runs"]))


if __name__ == "__main__":
    main()
