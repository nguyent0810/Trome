# Trome vs Chrome benchmark

Measures startup time and memory of the installed Trome and the installed
Google Chrome on the same set of 15 pages. Windows only, Python 3 stdlib only.
Results and conclusions: [RESULTS.md](RESULTS.md).

## Run

```sh
python -I tools/benchmark/bench.py --runs 3 --out tools/benchmark/results/<name>
python -I -m unittest discover -s tools/benchmark -p "test_*.py"
```

Options: `--browsers trome,chrome,trome-no-ublock,trome-userjs`,
`--settle 90`, `--late 300`, `--trome <floorp.exe>`, `--chrome <chrome.exe>`,
`--user-js <file>` (A/B-test prefs on the installed build), `--verify`
(read Chrome's tab list over a DevTools port; off for real runs).

## What one run does

1. Creates a fresh, empty profile directory.
2. Launches the browser with all 15 URLs on the command line:
   - Trome: `floorp.exe -no-remote -profile <dir> <url>...`
   - Chrome: `chrome.exe --user-data-dir=<dir> --no-first-run
     --no-default-browser-check <url>...`
   Both open every URL as a tab (checked: Trome's session store lists the 15
   pages plus one leading `about:blank`; Chrome's DevTools list shows 15).
3. **Startup**: time from process creation to the first visible top-level
   window with a title, owned by the browser's process tree.
4. **Settled sample** at 90 s after launch: sum of private bytes
   (`PrivateUsage`) and working set over the browser's process tree.
5. **Late sample** 300 s after the settled one (6.5 min after launch).
6. Closes the windows with `WM_CLOSE`, waits for the tree to exit (kills only
   that tree after 45 s), deletes the profile.

Browsers are interleaved (Trome, Chrome, Trome, ...) so background noise is
spread over both, and medians are reported.

The process tree is every process whose parent chain leads to the launched
PID (the Gecko launcher process exits early; its children still carry its PID
as parent), filtered to executables in the browser's install directory.
Each process is tagged with its role from its command line (`main`, `tab`,
`gpu`, `renderer`, ...), and the JSON keeps per-process numbers.

## Files

- `bench.py`: orchestration (launch, sample, close).
- `winproc.py`: Win32 calls through ctypes (process snapshot, memory
  counters, command lines, windows, idle time).
- `benchcore.py`: pure calculations (medians, process tree, tables,
  mozLz4 session decoding), covered by `test_benchmark.py`.
- `results/<name>/results.json|md`: raw runs and the median table.

## Caveats

- Working sets of different processes share pages (DLLs, shared memory), so
  their sum overstates real RAM use; private bytes do not double count.
- Pages are visited logged out; logged-in chat apps use more memory.
- Fresh profiles measure a first start; Trome also downloads uBlock Origin
  from addons.mozilla.org on first start (policy), Chrome has no extensions.
  `trome-no-ublock` runs a copy of the install without `policies.json`.
- Trome's idle-memory-reclaim runs only while the user is idle; each sample
  records `input_idle_s`.
