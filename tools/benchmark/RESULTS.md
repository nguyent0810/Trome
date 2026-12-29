# Trome vs Chrome: results

Measured 2026-12-29 with [bench.py](README.md). Raw runs:
[results/baseline](results/baseline/results.json),
[results/after](results/after/results.json).

## Machine and versions

| | |
|---|---|
| CPU | Intel Core i5-12400F (6 cores / 12 threads), discrete GPU |
| RAM | 16 GB (15.9 GB usable) |
| OS | Windows 11 Pro 10.0.26300 |
| Trome before | 12.21.6@162.0.1, local build `trome-20261229-0516` (Firefox 162.0.1 engine) |
| Trome after | 12.21.6@162.0.1, local build `trome-20261229-0654` (this branch) |
| Chrome | 159.0.8154.113, no extensions |

## Method (short)

15 tabs (7 social apps logged out + 8 popular sites), fresh profile each run,
browsers run interleaved, 3 runs each, medians. Startup = launch to first
visible titled window. Memory = sum over the browser's process tree of
private bytes (commit) and working set at 90 s, at 6.5 min (+5 min) and,
in the "after" run only, at 12.5 min ("long"). Details in README.md.

## Baseline (before optimization)

Installed build `trome-20261229-0516`; `trome-no-ublock` is the same build
without the uBlock Origin policy. Percentages are against Chrome.

| Metric | trome (n=3) | chrome (n=3) | trome-no-ublock (n=3) |
|---|---|---|---|
| Startup to titled window | 2.17 s (+135.8%) | 0.92 s | 2.14 s (+132.6%) |
| Private, settled | 3644 MB (+35.4%) | 2691 MB | 3612 MB (+34.2%) |
| Working set, settled | 4567 MB (+27.4%) | 3584 MB | 4476 MB (+24.9%) |
| Processes, settled | 29 (-9.4%) | 32 | 34 (+6.2%) |
| Private, +5 min | 3526 MB (+35.3%) | 2605 MB | 3563 MB (+36.7%) |
| Working set, +5 min | 4418 MB (+39.5%) | 3168 MB | 3506 MB (+10.7%) |
| Processes, +5 min | 27 (-15.6%) | 32 | 32 (+0.0%) |
| Tabs seen | 16 | n/a | 16 |

Per process role, private MB at 90 s (median of 3):

| Role | Trome | Chrome |
|---|---|---|
| Browser/main process | 414 | 140 |
| GPU process | 718 | 403 |
| Page processes (tab / renderer) | 2437 | 2030 |
| Other (RDD, utility, crash helper) | 85 | 116 |

## After optimization

Installed build `trome-20261229-0654` from this branch. This run adds a
third sample at 12.5 min to show Trome's existing tab auto-unload, which
unloads idle non-chat tabs after 10 minutes once the browser uses 2 GB.

| Metric | trome (n=3) | chrome (n=3) |
|---|---|---|
| Startup to titled window | 1.44 s (+274.5%) | 0.38 s |
| Private, settled | 3508 MB (+30.3%) | 2693 MB |
| Working set, settled | 4477 MB (+21.5%) | 3686 MB |
| Processes, settled | 29 (-9.4%) | 32 |
| Private, +5 min | 3518 MB (+34.2%) | 2622 MB |
| Working set, +5 min | 4086 MB (+12.5%) | 3631 MB |
| Processes, +5 min | 28 (-12.5%) | 32 |
| Private, long | 2810 MB (+13.2%) | 2482 MB |
| Working set, long | 3149 MB (-7.8%) | 3417 MB |
| Processes, long | 23 (-28.1%) | 32 |
| Tabs seen | 16 | n/a |

Trome before vs after (private MB, medians):

| Sample | Trome before | Trome after | Change | Chrome (same runs) |
|---|---|---|---|---|
| 90 s | 3644 | 3508 | -3.7% | 2691 / 2693 |
| +5 min | 3526 | 3518 | -0.2% | 2605 / 2622 |
| Startup | 2.17 s | 1.44 s | | 0.92 s / 0.38 s |

These differences are **within run-to-run noise** (Trome's own runs spread
3411 to 3983 MB). Startup got faster for both browsers between the two
sessions, so it reflects disk cache and machine load, not the change. The
pref change below cannot be credited with a measured gain.

## What was changed and why

Only `static/gecko/pref/override.ini` was changed:

- `browser.sessionhistory.max_total_viewers = 4` (Gecko picks 8 on this
  machine). It caps how many previous pages stay alive in the back/forward
  cache across all tabs. It is harmless (going back more than 4 pages
  reloads instead of restoring instantly) and saves memory in long sessions,
  but this benchmark does almost no back navigation, so the saving does not
  show here.

Candidates checked and **not** changed, with the evidence
(diagnostic: Gecko memory reporters read through Marionette on the installed
build, 90 s after opening the same 15 tabs):

| Candidate | Finding | Decision |
|---|---|---|
| `dom.ipc.processPrelaunch.fission.number` | no preallocated process existed at 90 s | unchanged (would only slow new-site loads) |
| `browser.newtab.preload` | preloaded new tab costs 1.9 MB in the main process | unchanged (would slow Ctrl+T) |
| Session restore on demand | already the default (`restore_on_demand = true`) | unchanged |
| Unload tabs on low memory | `browser.tabs.unloadOnLowMemory` already true; Trome's own auto-unload already on and visibly working (long sample) | unchanged |
| DNS / link prefetch | affects network latency, not memory; disabling slows navigation | unchanged |
| Memory cache | 11 MB in the main process | unchanged |
| `dom.ipc.processCount.webIsolated` | only matters for several tabs of the same site; lowering trades responsiveness isolation | unchanged; Fission untouched |
| Heavy Floorp startup features | main-process explicit heap is 182 MB in total, mostly Gecko itself (JS runtime, script preloader, startup cache); Floorp/Trome UI scripts are a small part | nothing worth disabling found |
| uBlock Origin | with vs without: within 1% at 90 s (first-start caveat below) | kept |

## Conclusion

Medians, after optimization, 15 tabs, fresh profiles:

- At 90 s: **Trome uses 30.3% more private memory than Chrome** (3508 vs
  2693 MB). Working set: 21.5% more.
- At 6.5 min: **Trome uses 34.2% more private memory than Chrome**
  (3518 vs 2622 MB).
- At 12.5 min, after Trome's auto-unload has unloaded idle non-chat tabs:
  **Trome uses 13.2% more private memory than Chrome** (2810 vs 2482 MB),
  but **7.8% less working set** (3149 vs 3417 MB). Chrome kept all its
  processes (32); Trome went from 29 to 23.
- Startup to first window: Trome is slower, 1.44 s vs 0.38 s on a first
  start, and about 1.1 s vs 0.3 s on a warm start.

So, honestly: **Trome is not lighter or faster to start than Chrome on this
test.** Preference tuning cannot close the gap; the measurable gain from
this round is nil. The gap is in the engine:

- GPU process: about +300 MB (718 vs 403 MB);
- main process: about +270 MB (414 vs 140 MB, mostly Gecko runtime and
  caches);
- page processes: about +400 MB (Fission gives some sites a separate
  service-worker process, and each Gecko content process carries about
  10 MB of JS runtime).

What does work in Trome's favour is tab auto-unload in long sessions, which
Chrome did not do within 12.5 min with its default settings.

Next steps that could change the result (not done here): investigate GPU
process commit (WebRender/D3D settings, with A/B measurement), profile the
~1 s warm start with the Gecko profiler, and offer a shorter auto-unload
delay as a user setting.

## Limitations

- **Noise.** Three other agents were running development browsers and a
  local AI server (ComfyUI) during all runs; free RAM swung between about
  1.5 and 8.7 GB. Runs were interleaved to spread this over both browsers,
  but individual runs differ by up to ~10%. Differences under ~5% are not
  meaningful with n=3.
- In the baseline, Chrome run 3 had exited on its own before the +5 min
  sample (cause unknown; nothing in the harness closes it early). That
  sample is excluded, so Chrome's +5 min baseline median is from 2 runs.
- Trome opens one extra `about:blank` tab before the 15 URLs (16 tabs vs
  15); it costs about 30 MB (one small process).
- **Working set sums double count** shared pages and depend on how hard
  Windows trims processes under memory pressure; private bytes are the
  steadier number and the one the conclusion uses.
- **First start only.** Every run uses a brand-new profile. Trome also has
  to download and install uBlock Origin on that first start, so most pages
  load before the ad blocker is active: its blocking benefit is mostly not
  captured, its cost is. `trome-no-ublock` (same build without the policy)
  measures within noise of Trome with uBlock.
- **Startup is disadvantaged for Trome by the harness.** Firefox's pre-XUL
  skeleton window is not shown when `-profile` is passed, which the
  benchmark requires. A separate warm-start check (same profile, 5
  relaunches, no URLs) gave Trome 1.09 s median vs Chrome 0.27 s, so Trome
  is slower to show its window even when warm; the skeleton window a user
  sees with the default profile was not measured.
- **Logged out.** Logged-in Zalo/Messenger/Gmail use considerably more
  memory in both browsers.
- **Not measured:** CPU use, battery, page-load speed, scrolling smoothness.
- The final Trome will also ship the Vietnamese language pack (policy
  `RequestedLocales` from another branch, downloaded from AMO in the first
  ~30 s of a new profile). Neither measured build includes it.

## Round 4, phase 1 (2026-12-29): PGO, skeleton UI, pref candidates

Not the final benchmark (that runs after all round-4 branches are merged).
Raw data: `C:\Users\Admin\Downloads\temp\trome-shots\R4-P-ab\`.

**PGO.** The installed build uses Floorp-Runtime `daily-1260`
(artifact sha256 `e1d8dfce...bd6e`, equal to the cached file). Its run
51949123173 is "Daily Runtime Build [PGO]" with jobs "Windows x64 PGO
Stage 1/2/3" all successful; stage 3 builds with `--enable-profile-use=cross`
and `MOZ_LTO=cross` (`.github/workflows/scripts/setup-floorp.sh`). So the
build already has PGO + LTO; no before/after to measure. The download used
`releases/latest`, which can be a non-PGO build (`daily-1237` was a manual
non-PGO dispatch published as a normal release), so packaging now picks the
newest successful [PGO] release built from the checked-out Runtime commit
(`tools/local-package/runtime_release.py`) and checks its sha256.

**Skeleton UI.** It is never shown by the installed Trome (nor Floorp),
whatever the command line. `PreXULSkeletonUI.cpp` (prebuilt mozglue) uses
`<vendor>\<name>` = `Ablaze\Floorp` for two paths: the lock file
`%LOCALAPPDATA%\Ablaze\Floorp\SkeletonUILock-<hash>` and the
`StartWithLastProfile` check in `%APPDATA%\Ablaze\Floorp\profiles.ini`.
Floorp keeps its data in `%APPDATA%\Floorp` (`Profile=Floorp`), so the lock
directory does not exist (`FailedGettingLock`) and neither does that
profiles.ini (`FilesystemFailure`), although the registry has
`<Trome floorp.exe>|Enabled = 1`. (Upstream also only treats `-profile` as
explicit when it sits at a specific argv index, so the profiles.ini check
runs with `-profile` too.) Verified with `MOZ_LOG=PreXULSkeletonUI`: only
after temporarily creating the empty lock directory and a two-line
`%APPDATA%\Ablaze\Floorp\profiles.ini` (removed right after) does the log
reach "Enabled reg key exists, value is 1". Startup scenario, 1 run, 3 warm
starts each, same session:

| | as installed | skeleton possible |
|---|---|---|
| First start: first visible window | 0.69 s | 0.03 s |
| First start: browser ready (`sessionRestored`) | 1.68 s | 1.46 s |
| Warm: first visible window | 0.80 s | 0.03 s |
| Warm: browser ready | 1.10 s | 1.28 s |

The window appears at once, but n=1 cannot say whether "ready" changes
(warm +0.18 s here). Not enabled: the files would live in Floorp's shared
vendor folder and also change the real Floorp install. The proper fix is in
Floorp-Runtime (build those two paths from `MOZ_APP_PROFILE`); an artifact
build cannot patch mozglue. `Services.startup.showedPreXULSkeletonUI`
stayed false even when the window appeared, so the harness relies on the
window timings.

The phase-1 startup numbers were taken with `-marionette` (needed for
`sessionRestored`) and Trome only, so they are not comparable with Chrome.
The final run measures startup without Marionette (`--ready` is opt-in)
and flips the browser order every run.

**Pref candidates** (sidebar scenario, sample at 150 s, 2 runs each,
interleaved, about:memory per process; `all-candidates.user.js` =
`browser.ml.enable`, `browser.ml.chat.enabled`, `browser.ml.linkPreview.enabled`,
`browser.tabs.groups.smart.enabled` = false, `image.mem.surfacecache.max_size_kb`
= 524288, `gfx.canvas.accelerated.cache-size` = 128,
`dom.ipc.processCount.webIsolated` = 1, `browser.sessionstore.max_tabs_undo` = 10):

| Median | default | all candidates |
|---|---|---|
| Private (process tree) | 3299 MB | 3325 MB |
| about:memory explicit | 1994 MB | 1973 MB |
| Main process explicit | 366 MB | 376 MB |
| GPU process explicit | 21.5 MB | 21.6 MB |
| Content processes (webIsolated) | 11, 1202 MB | 12, 1224 MB |

No candidate gives a measurable gain here: no inference (ML) process is
started without using an AI feature; decoded images total about 27 MB, far
below either surface-cache cap; the GPU process holds about 22 MB explicit,
so the canvas cache is nowhere near 256 MB. None was added to
`override.ini`; each one only trades a feature or smoothness for a
worst-case cap. `restore_pinned_tabs_on_demand` was not changed because a
pinned chat tab would then get no messages until clicked.
