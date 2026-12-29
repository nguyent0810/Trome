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

__BASELINE__

Per process role, private MB at 90 s (median of 3):

| Role | Trome | Chrome |
|---|---|---|
| Browser/main process | 414 | 140 |
| GPU process | 718 | 403 |
| Page processes (tab / renderer) | 2437 | 2030 |
| Other (RDD, utility, crash helper) | 85 | 116 |

## After optimization

__AFTER__

## What was changed and why

__CHANGES__

## Conclusion

__CONCLUSION__

## Limitations

- **Noise.** Three other agents were running development browsers and a
  local AI server (ComfyUI) during all runs; free RAM swung between about
  1.5 and 7.7 GB. Runs were interleaved to spread this over both browsers,
  but individual runs differ by up to ~10%. Differences under ~5% are not
  meaningful with n=3.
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
