"""Pick the Floorp-Runtime release whose prebuilt artifact Trome packages.

`releases/latest` is not safe: a manually dispatched non-PGO build
(daily-1237) was published as a normal release, so "latest" can silently be
a build without PGO/LTO. This picks the newest `daily-N` release that:
  - is not a prerelease (debug builds are prereleases),
  - was produced by a successful "Daily Runtime Build [PGO]" run N,
  - was built from the same Runtime commit as the local checkout (the
    artifact must match the sources `mach build` uses),
  - has the requested asset.

Usage (prints shell assignments RUNTIME_TAG, RUNTIME_SHA256, RUNTIME_URL,
RUNTIME_COMMIT, quoted for `eval`):
  python -I runtime_release.py --sha <runtime HEAD> --asset <file name>
Without --sha any Runtime commit is accepted (RUNTIME_COMMIT says which).
Set GITHUB_TOKEN to raise the API rate limit (public data, no scope needed).
"""

import argparse
import json
import os
import re
import shlex
import sys
import urllib.request

REPO = "Floorp-Projects/Floorp-Runtime"
WORKFLOW = "daily-build.yml"
API = "https://api.github.com"
_DAILY = re.compile(r"^daily-(\d+)$")
_DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")


def select_release(releases, runs, runtime_sha, asset_name):
    """{"tag", "sha256", "url", "commit"} of the newest PGO release, or None.

    runtime_sha None accepts a release built from any Runtime commit.
    """
    runs_by_number = {r.get("run_number"): r for r in runs}
    candidates = []
    for rel in releases:
        match = _DAILY.match(rel.get("tag_name") or "")
        if not match or rel.get("prerelease") or rel.get("draft"):
            continue
        run = runs_by_number.get(int(match.group(1)))
        if (not run or run.get("conclusion") != "success"
                or "[PGO]" not in (run.get("display_title") or "")
                or (runtime_sha is not None and run.get("head_sha") != runtime_sha)):
            continue
        asset = next((a for a in rel.get("assets") or []
                      if a.get("name") == asset_name), None)
        digest = (asset or {}).get("digest") or ""
        if not _DIGEST.match(digest):
            continue
        candidates.append((int(match.group(1)), {
            "tag": rel["tag_name"],
            "sha256": digest[len("sha256:"):],
            "url": asset["browser_download_url"],
            "commit": run.get("head_sha"),
        }))
    return max(candidates, key=lambda c: c[0])[1] if candidates else None


def _get(path):
    request = urllib.request.Request(API + path, headers={
        "Accept": "application/vnd.github+json", "User-Agent": "runtime-release"})
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def shell_assignments(chosen):
    """LF-only `NAME=value` lines, each value quoted for the shell."""
    names = (("RUNTIME_TAG", "tag"), ("RUNTIME_SHA256", "sha256"),
             ("RUNTIME_URL", "url"), ("RUNTIME_COMMIT", "commit"))
    return "".join(f"{name}={shlex.quote(str(chosen[key]))}\n"
                   for name, key in names)


def main(argv=None, get=_get, stdout=sys.stdout, stderr=sys.stderr):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sha", help="Floorp-Runtime commit (default: any)")
    parser.add_argument("--asset", required=True)
    args = parser.parse_args(argv)
    releases = get(f"/repos/{REPO}/releases?per_page=100")
    runs = get(f"/repos/{REPO}/actions/workflows/{WORKFLOW}/runs"
               "?per_page=100")["workflow_runs"]
    chosen = select_release(releases, runs, args.sha, args.asset)
    if not chosen:
        print(f"No successful [PGO] Floorp-Runtime release built from {args.sha} "
              f"has {args.asset}.", file=stderr)
        newest = select_release(releases, runs, None, args.asset)
        if newest:
            print(f"Newest PGO release: {newest['tag']}, built from Runtime "
                  f"commit {newest['commit']}. Check out that commit in the "
                  "Runtime tree, or set RUNTIME_TAG to reuse a cached artifact.",
                  file=stderr)
        return 1
    stdout.write(shell_assignments(chosen))
    stdout.flush()
    return 0


if __name__ == "__main__":
    # LF only, so `eval` in a POSIX shell never sees a carriage return.
    sys.stdout.reconfigure(newline="\n")
    sys.exit(main())
