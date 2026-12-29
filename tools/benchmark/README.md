# Trome vs Chrome benchmark

Measures startup time and memory of the installed Trome and the installed
Google Chrome on the same set of 15 pages. Windows only, Python 3 stdlib only.
Results and conclusions: [RESULTS.md](RESULTS.md).

## Run

```sh
python -I tools/benchmark/bench.py --runs 3 --out tools/benchmark/results/<name>
python -I -m unittest discover -s tools/benchmark -p "test_*.py"
```

Scenarios (`--scenario`):

- `tabs` (default, round 3): both browsers open the same 15 URLs as tabs.
  Samples `settled:90,late:390`.
- `sidebar` (round 4, the user's real setup): Trome opens the 7 social apps
  of its sidebar preset (Messenger, Zalo, WhatsApp, Facebook, Gmail, Slack,
  Telegram) as sidebar apps plus 8 popular sites as tabs; Chrome, which has
  no sidebar apps, opens the same 15 URLs as tabs. Samples
  `settled:90,m10:600,m30:1800`. Final runs add `--cpu-idle 300`.
- `startup`: no URLs; one first start on a new profile, then `--warm 5`
  restarts of the same profile. Reports time to the first visible window
  and to the titled window. Trome runs without Marionette, as a user starts
  it; `--ready` adds `-marionette` to also record "browser ready" (Gecko's
  `sessionRestored` milestone).

Round 4 final run, interleaved, 3 runs each:

```sh
python -I tools/benchmark/bench.py --scenario sidebar --cpu-idle 300 --runs 3 --out tools/benchmark/results/r4-sidebar
python -I tools/benchmark/bench.py --scenario tabs --about-memory --runs 3 --out tools/benchmark/results/r4-tabs
python -I tools/benchmark/bench.py --scenario startup --runs 3 --out tools/benchmark/results/r4-startup
```

Options: `--browsers trome,chrome,trome-no-ublock,trome-userjs`,
`--samples name:seconds,...` (seconds after launch), `--cpu-idle N`,
`--background minimize|none`, `--about-memory`, `--app-gap 3`,
`--warm 5`, `--ready`, `--trome <floorp.exe>`, `--chrome <chrome.exe>`,
`--user-js <file>` (A/B-test prefs on the installed build), `--verify`
(read Chrome's tab list over a DevTools port; off for real runs),
`--rerender` (rebuild results.md from results.json).

## What one run does

1. Creates a fresh, empty profile directory. For Trome it writes a `user.js`
   with the A/B prefs (`--user-js`) and, when Marionette is used, only
   `marionette.port` (a free port chosen for each launch) and
   `remote.prefs.recommended=false` (so Marionette
   changes no other preference). In the sidebar scenario it also sets
   `floorp.panelSidebar.openedPanels` to the 7 apps, as for a user who has
   used them before (Trome then preloads the chat apps itself).
2. Launches the browser with the scenario's URLs on the command line:
   - Trome: `floorp.exe [-marionette] -no-remote -profile <dir> <url>...`
     (Marionette in the sidebar scenario, with `--about-memory`, and in the
     startup scenario with `--ready`; started with
     `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` so it may run chrome-context
     scripts). The harness first checks that `Services.appinfo.processID`
     belongs to the process tree it launched; if not, the run is aborted
     and that browser is left alone.
   - Chrome: `chrome.exe --user-data-dir=<dir> --no-first-run
     --no-default-browser-check <url>...`
3. **Startup**: time from process creation to the first visible top-level
   window (any title), and to the first one with a title. Trome with
   Marionette also reports "ready" (`sessionRestored`).
4. Sidebar scenario: opens each sidebar app once through Trome's own
   `window.floorpPanelSidebarOpen(id)`, `--app-gap` seconds apart (the
   last one, Telegram, stays shown).
5. **Samples** at the scheduled times after launch: sum of private bytes
   (`PrivateUsage`) and working set over the browser's process tree, per
   process role. For Trome with Marionette, also an **about:memory report**
   of every process (`nsIMemoryInfoDumper`), saved as
   `<out>/about-memory/<label>-run<n>-<sample>.json.gz` (load it in
   about:memory) and summarized per process (explicit including
   heap-unclassified, resident-unique, top-level explicit categories).
6. **CPU when idle** (`--cpu-idle N`): the windows are minimized N seconds
   before the last sample (or, if the previous sample's work overran, as
   soon as it finished; the real length is `cpu_idle.window_s`) and the CPU
   time (user + kernel) used by the
   process tree in those N quiet seconds is recorded. Processes that exit
   in the window are counted in `cpu_idle.exited`; their last seconds are
   lost.
7. Closes the browser (Trome through Marionette, otherwise `WM_CLOSE`),
   waits for the tree to exit (kills only that tree after 45 s), deletes
   the profile.

Browsers are interleaved and the order flips every run (Trome, Chrome;
Chrome, Trome; ...) so background noise and disk-cache warmth are spread
over both, and medians are reported.

The process tree is every process whose parent chain leads to the launched
PID (the Gecko launcher process exits early; its children still carry its PID
as parent), filtered to executables in the browser's install directory.
Each process is tagged with its role from its command line (`main`, `tab`,
`gpu`, `renderer`, ...), and the JSON keeps per-process numbers.

## Files

- `bench.py`: orchestration (launch, sample, close).
- `marionette.py`: minimal Marionette client (startup milestones, sidebar
  API, about:memory dumps).
- `winproc.py`: Win32 calls through ctypes (process snapshot, memory
  counters, command lines, windows, idle time).
- `benchcore.py`: pure calculations (medians, process tree, tables,
  mozLz4 session decoding, about:memory summaries, CPU deltas, sample
  schedules, user.js), covered by `test_benchmark.py`.
- `results/<name>/results.json|md`: raw runs and the median table.

## Caveats

- Working sets of different processes share pages (DLLs, shared memory), so
  their sum overstates real RAM use; private bytes do not double count.
- Pages are visited logged out; logged-in chat apps use more memory.
- Marionette sets `navigator.webdriver` in pages and costs a few MB in the
  main process; Chrome runs without automation. Startup numbers of the
  `tabs` scenario without `--about-memory` have no Marionette.
- Trome currently never shows the pre-XUL skeleton window (see RESULTS.md,
  round 4); the harness never writes the registry or Floorp's profiles.
- Fresh profiles measure a first start; Trome also downloads uBlock Origin
  from addons.mozilla.org on first start (policy), Chrome has no extensions.
  `trome-no-ublock` runs a copy of the install without `policies.json`.
- Trome's idle-memory-reclaim runs only while the user is idle; each sample
  records `input_idle_s`.
