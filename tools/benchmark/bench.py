"""Trome vs Chrome memory/startup benchmark (Windows, Python stdlib only).

Usage (from the repository root):
  python -I tools/benchmark/bench.py --runs 3 --out <dir>
See README.md for what is measured and how.
"""

import argparse
import datetime
import gzip
import json
import os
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
from marionette import Marionette  # noqa: E402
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

# Trome's social sidebar preset (panel id, URL), in rail order. In the
# "sidebar" scenario Trome opens these as sidebar apps and only POPULAR_URLS as
# tabs; Chrome, which has no sidebar apps, opens the same 15 URLs as tabs.
SIDEBAR_APPS = [
    ("social-messenger", "https://www.messenger.com/"),
    ("social-zalo", "https://chat.zalo.me/"),
    ("social-whatsapp", "https://web.whatsapp.com/"),
    ("social-facebook", "https://www.facebook.com/"),
    ("social-gmail", "https://mail.google.com/mail/"),
    ("social-slack", "https://app.slack.com/client"),
    ("social-telegram", "https://web.telegram.org/a/"),
]
DEFAULT_SAMPLES = {
    "tabs": "settled:90,late:390",
    "sidebar": "settled:90,m10:600,m30:1800",
}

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


def scenario_urls(kind, scenario):
    if scenario == "sidebar":
        if kind == "firefox":
            return list(POPULAR_URLS)
        return [url for _, url in SIDEBAR_APPS] + POPULAR_URLS
    if scenario == "startup":
        return []
    return list(URLS)


def browser_args(kind, exe, profile, verify, urls, marionette=False):
    if kind == "firefox":
        # -marionette also lets the pre-XUL skeleton window appear with
        # -profile (PreXULSkeletonUI.cpp approves "profile" only then).
        flags = ["-marionette"] if marionette else []
        return [str(exe), *flags, "-no-remote", "-profile", str(profile), *urls]
    args = [str(exe), f"--user-data-dir={profile}", "--no-first-run",
            "--no-default-browser-check"]
    if verify:
        args.append(f"--remote-debugging-port={CHROME_DEVTOOLS_PORT}")
    return args + urls


def trome_prefs(scenario, marionette_port=None):
    prefs = {}
    if marionette_port:
        # A free port per launch, so the harness never drives another
        # browser (a dev build of another agent, a leftover run).
        prefs.update({"marionette.port": marionette_port,
                      # Do not let Marionette change any other preference.
                      "remote.prefs.recommended": False})
    if scenario == "sidebar":
        # Apps the user has opened before; Trome preloads the chat ones.
        prefs["floorp.panelSidebar.openedPanels"] = json.dumps(
            [panel for panel, _ in SIDEBAR_APPS])
    return prefs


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


def cpu_snapshot(roots, exe_dir):
    """{pid: (creation, cpu_seconds)} over the browser's own processes."""
    snap = {}
    for pid in tree(roots):
        info = winproc.memory(pid)
        if info is None or (info[2] and not info[2].lower().startswith(
                str(exe_dir).lower())):
            continue
        times = winproc.cpu_times(pid)
        if times:
            snap[pid] = times
    return snap


def dump_about_memory(client, path):
    """Save an about:memory report of every process (gzip JSON) to path."""
    client.script("""
        const [path] = arguments;
        return new Promise(resolve => {
          Cc["@mozilla.org/memory-info-dumper;1"]
            .getService(Ci.nsIMemoryInfoDumper)
            .dumpMemoryReportsToNamedFile(path, () => resolve(true), null,
                                          false, false);
        });""", str(path))
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        return benchcore.memory_report_summary(json.load(handle))


def ready_epoch(client, deadline_s=90):
    """Wall-clock time (s) of Gecko's "sessionRestored" startup milestone.

    It is recorded after the first window's delayed startup and session
    restore: the browser is ready for input.
    """
    end = time.monotonic() + deadline_s
    while time.monotonic() < end:
        ms = client.script("""
            const info = Services.startup.getStartupInfo();
            return info.sessionRestored ? info.sessionRestored.getTime() : null;""")
        if ms:
            return ms / 1000.0
        time.sleep(0.25)
    return None


def open_sidebar_apps(client, gap_s):
    """Open every social sidebar app once, as a user going through them."""
    end = time.monotonic() + 60
    while client.script(
            "return typeof window.wrappedJSObject.floorpPanelSidebarOpen") != "function":
        if time.monotonic() > end:
            raise RuntimeError("social sidebar API not available")
        time.sleep(0.5)
    opened = []
    for panel, _ in SIDEBAR_APPS:
        if client.script(
                "return window.wrappedJSObject.floorpPanelSidebarOpen(arguments[0]);",
                panel):
            opened.append(panel)
        time.sleep(gap_s)
    return opened


def sidebar_snapshot(client):
    return client.script("""
        const snap = window.wrappedJSObject.floorpPanelSidebarSnapshot?.() ?? [];
        return snap.map(e => ({id: e.id, loaded: e.loaded}));""")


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


def quit_trome(client):
    try:
        client.script("setTimeout(() => Services.startup.quit("
                      "Ci.nsIAppStartup.eForceQuit), 200); return true;")
    except (OSError, RuntimeError):
        pass
    client.close()


def close_browser(roots, timeout=45, client=None):
    if client is not None:
        quit_trome(client)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline and tree(roots):
            time.sleep(0.5)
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


def launch(browser, profile, args, urls, marionette, scenario):
    """Start the browser; return (process roots, startup timings, client)."""
    port = benchcore.free_port() if marionette else None
    write_user_js(browser, profile, scenario, port)
    cmd = browser_args(browser["kind"], browser["exe"], profile, args.verify,
                       urls, marionette)
    t0_epoch = time.time()
    t0 = time.perf_counter()
    # Gecko writes a lot of console logging; keep the harness output readable.
    env = dict(os.environ)
    if marionette:
        # Chrome-context scripts (startup info, sidebar API, about:memory).
        env["MOZ_REMOTE_ALLOW_SYSTEM_ACCESS"] = "1"
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, env=env)
    roots = {proc.pid}
    timings = {"startup_visible_s": None, "startup_s": None, "ready_s": None,
               "first_title": None}
    while time.perf_counter() - t0 < 60:
        pids = tree(roots)
        if timings["startup_visible_s"] is None and winproc.visible_windows(pids):
            timings["startup_visible_s"] = round(time.perf_counter() - t0, 3)
        windows = winproc.visible_titled_windows(pids)
        if windows:
            timings["startup_s"] = round(time.perf_counter() - t0, 3)
            timings["first_title"] = windows[0][2]
            if timings["startup_visible_s"] is None:
                timings["startup_visible_s"] = timings["startup_s"]
            break
        time.sleep(0.02)
    client = None
    if marionette:
        verified = False
        try:
            client = Marionette.connect(port, alive=lambda: bool(tree(roots)))
            client.chrome()
            pid = client.script("return Services.appinfo.processID;")
            if not benchcore.session_belongs(pid, tree(roots)):
                raise RuntimeError(f"Marionette on port {port} is not our browser "
                                   f"(pid {pid}); run aborted")
            verified = True
            ready = ready_epoch(client)
            timings["skeleton_ui"] = client.script(
                "return Services.startup.showedPreXULSkeletonUI;")
        except Exception:
            if client is not None and not verified:
                # Another browser may have answered: never quit it.
                client.close()
                client = None
            close_browser(roots, timeout=5, client=client)
            raise
        if ready:
            timings["ready_s"] = round(ready - t0_epoch, 3)
    return roots, timings, client, t0


def write_user_js(browser, profile, scenario, marionette_port):
    base = (browser["user_js"].read_text(encoding="utf-8")
            if browser.get("user_js") else "")
    prefs = (trome_prefs(scenario, marionette_port)
             if browser["kind"] == "firefox" else {})
    if base or prefs:
        (profile / "user.js").write_text(benchcore.user_js(prefs, base),
                                         encoding="utf-8")


def run_startup(browser, index, args):
    """First start on a new profile, then --warm restarts of the same one.

    Trome runs without Marionette (as a user starts it) unless --ready asks
    for Gecko's sessionRestored milestone, which needs it.
    """
    profile = Path(tempfile.mkdtemp(prefix=f"bench-{browser['label']}-",
                                    dir=args.work))
    marionette = browser["kind"] == "firefox" and args.ready
    log(f"{browser['label']} startup run {index}")
    attempts = []
    try:
        for attempt in range(args.warm + 1):
            roots, timings, client, _ = launch(browser, profile, args, [],
                                               marionette, "startup")
            time.sleep(args.startup_wait)
            close_browser(roots, client=client)
            log(f"  {'first' if attempt == 0 else 'warm'}: {timings}")
            attempts.append(timings)
            time.sleep(3)
    finally:
        remove_dir(profile)
    first, warm = attempts[0], attempts[1:]
    return {
        "label": browser["label"], "run": index, "samples": {}, "tabs": None,
        "marionette": marionette,
        "startup_visible_s": first["startup_visible_s"],
        "startup_s": first["startup_s"], "ready_s": first["ready_s"],
        "startup_warm_visible_s": benchcore.median(
            a["startup_visible_s"] for a in warm),
        "startup_warm_s": benchcore.median(a["startup_s"] for a in warm),
        "ready_warm_s": benchcore.median(a["ready_s"] for a in warm),
        "attempts": attempts,
    }


def run_once(browser, index, args):
    if args.scenario == "startup":
        return run_startup(browser, index, args)
    profile = Path(tempfile.mkdtemp(prefix=f"bench-{browser['label']}-",
                                    dir=args.work))
    is_trome = browser["kind"] == "firefox"
    marionette = is_trome and (args.scenario == "sidebar" or args.about_memory)
    log(f"{browser['label']} run {index}: starting ({args.scenario})")
    try:
        roots, timings, client, t0 = launch(
            browser, profile, args, scenario_urls(browser["kind"], args.scenario),
            marionette, args.scenario)
    except Exception:
        remove_dir(profile)
        raise
    log(f"  windows: {timings}")
    result = {"label": browser["label"], "run": index, **timings,
              "marionette": marionette, "samples": {}, "tabs": None}
    try:
        if client and args.scenario == "sidebar":
            result["sidebar_opened"] = open_sidebar_apps(client, args.app_gap)
            log(f"  sidebar apps opened: {len(result['sidebar_opened'])}")

        def wait_until(seconds):
            remaining = seconds - (time.perf_counter() - t0)
            if remaining > 0:
                time.sleep(remaining)

        schedule = args.schedule
        last_at = schedule[-1][1]
        cpu_start_at = last_at - args.cpu_idle if args.cpu_idle else None
        cpu_start = None
        dumps = args.out.resolve() / "about-memory"
        for name, at in schedule:
            if cpu_start_at is not None and at == last_at:
                # Starts after the previous sample (about:memory dump, session
                # file read) has finished, never during it.
                wait_until(cpu_start_at)
                if args.background == "minimize":
                    for hwnd, _ in winproc.visible_windows(tree(roots)):
                        winproc.minimize(hwnd)
                cpu_start = cpu_snapshot(roots, browser["exe"].parent)
                cpu_t0 = time.perf_counter()
            wait_until(at)
            if cpu_start is not None and at == last_at:
                result["cpu_idle"] = benchcore.cpu_delta(
                    cpu_start, cpu_snapshot(roots, browser["exe"].parent))
                result["cpu_idle"]["window_s"] = round(time.perf_counter() - cpu_t0, 1)
                result["cpu_idle_s"] = result["cpu_idle"]["cpu_s"]
            data = sample(roots, browser["exe"].parent)
            if client:
                if args.scenario == "sidebar":
                    data["sidebar"] = sidebar_snapshot(client)
                if args.about_memory or args.scenario == "sidebar":
                    dumps.mkdir(parents=True, exist_ok=True)
                    report = dump_about_memory(
                        client, dumps / f"{browser['label']}-run{index}-{name}.json.gz")
                    data["explicit_mb"] = report["total"]["explicit_mb"]
                    data["resident_unique_mb"] = report["total"]["resident_unique_mb"]
                    data["about_memory"] = report
            result["samples"][name] = data
            log(f"  {name} ({at}s): {data['private_mb']} MB private, "
                f"{data['processes']} processes"
                + (f", explicit {data['explicit_mb']} MB" if "explicit_mb" in data else ""))
            if name == schedule[0][0]:
                tab_urls = (firefox_tabs(profile) if is_trome
                            else chrome_tabs() if args.verify else None)
                if tab_urls is not None:
                    result["tabs"] = len(tab_urls)
                    result["tab_urls"] = tab_urls
        if "cpu_idle" in result:
            log(f"  CPU in {args.cpu_idle}s quiet: {result['cpu_idle']}")
    finally:
        result["close"] = close_browser(roots, client=client)
        remove_dir(profile)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--scenario", choices=["tabs", "sidebar", "startup"],
                        default="tabs",
                        help="tabs: 15 tabs; sidebar: Trome 7 sidebar apps + 8 tabs, "
                             "Chrome 15 tabs; startup: first and warm starts")
    parser.add_argument("--samples",
                        help="name:seconds-after-launch list; default "
                             + "; ".join(f"{k}: {v}" for k, v in DEFAULT_SAMPLES.items()))
    parser.add_argument("--cpu-idle", type=int, default=0,
                        help="measure CPU seconds over this many quiet seconds "
                             "ending at the last sample (e.g. 300)")
    parser.add_argument("--background", choices=["minimize", "none"],
                        default="minimize",
                        help="minimize the browser windows during --cpu-idle")
    parser.add_argument("--about-memory", action="store_true",
                        help="save an about:memory report of Trome at each sample "
                             "(always on in the sidebar scenario)")
    parser.add_argument("--app-gap", type=float, default=3.0,
                        help="seconds between opening two sidebar apps")
    parser.add_argument("--warm", type=int, default=5,
                        help="startup scenario: warm restarts per run")
    parser.add_argument("--ready", action="store_true",
                        help="startup scenario: start Trome with Marionette to "
                             "also record sessionRestored (adds -marionette)")
    parser.add_argument("--startup-wait", type=float, default=8.0,
                        help="startup scenario: seconds to stay open per start")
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
    try:
        args.schedule = benchcore.parse_samples(
            args.samples or DEFAULT_SAMPLES.get(args.scenario, "settled:90"))
    except ValueError as error:
        parser.error(str(error))
    if args.cpu_idle and args.cpu_idle > args.schedule[-1][1]:
        parser.error("--cpu-idle is longer than the time to the last sample")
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
        "scenario": args.scenario, "samples": args.schedule,
        "cpu_idle_s": args.cpu_idle, "background": args.background,
        "urls": {"firefox": scenario_urls("firefox", args.scenario),
                 "chromium": scenario_urls("chromium", args.scenario)},
        "sidebar_apps": SIDEBAR_APPS if args.scenario == "sidebar" else [],
    }
    runs = []
    if args.runs < 1:
        parser.error("--runs must be at least 1")
    for index in range(1, args.runs + 1):
        # Interleaved, and the order flips every run, so background noise and
        # disk-cache warmth do not always favour the same browser.
        for label in benchcore.run_order([b["label"] for b in browsers], index):
            browser = next(b for b in browsers if b["label"] == label)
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
