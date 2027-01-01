#!/usr/bin/env bash
# R9 E2E session: take the shared browser lock, start the local server and
# the dev browser with production focus/occlusion/priority prefs, run the
# MCP E2E client, always clean up (browser, server, dummy files, lock).
# Usage: bash tools/r9-e2e/session.sh [e2e|hold]   (hold: leave for manual checks, no cleanup of browser)
LOCK=/c/Users/Admin/AppData/Local/Temp/claude/trome-browser.lock
WT=/c/Users/Admin/Downloads/temp/wt-r9-e2e
SCR=${R9_SCRATCH:-/c/Users/Admin/AppData/Local/Temp/claude/s/689444026943/scratchpad}
OUTP=${E2E_OUT:-C:/Users/Admin/Downloads/temp/trome-shots/R9-E2E}
until mkdir "$LOCK" 2>/dev/null; do sleep 20; done
echo "r9-e2e $(date)" > "$LOCK/owner"
export PATH="/c/Users/Admin/AppData/Local/Microsoft/WinGet/Packages/DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe:$PATH"
export FLOORP_DEV_RUNTIME_DISTRIBUTION=release
cd "$WT"
SRV_PID=
BIG="$SCR/r9e2e-video-500mb.mp4"
DROP="$SCR/r9e2e-clip-64mb.mp4"
PJ=$WT/_dist/profile/test/prefs.js
PROD_PREFS='focusmanager.testmode\|window_occlusion_tracking.enabled\|processPriorityManager.enabled\|input_events.security.min'
cleanup() {
  cd "$WT" && deno task -q dev-tool stop >/dev/null 2>&1
  sleep 3
  # The test profile is shared with the test runner: drop the production
  # prefs again so colocated tests run with their usual values.
  [ -f "$PJ" ] && grep -v "$PROD_PREFS" "$PJ" > "$PJ.tmp" && mv "$PJ.tmp" "$PJ"
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null
  rm -f "$BIG" "$DROP"
  rm -rf "$LOCK"
  echo "=== released $(date)"
}
trap cleanup EXIT
# Dummy "videos" (random-ish header + zeros).
deno eval "
  for (const [p, mb] of [['$(cygpath -m "$BIG")', 500], ['$(cygpath -m "$DROP")', 64]]) {
    const f = await Deno.open(p, { create: true, write: true, truncate: true });
    const chunk = new Uint8Array(1 << 20); crypto.getRandomValues(chunk.subarray(0, 65536));
    for (let i = 0; i < mb; i++) await f.write(chunk);
    f.close();
  }"
ls -la "$BIG" "$DROP"
deno run --allow-net=127.0.0.1 --allow-read tools/r9-e2e/server.ts 8790 > "$SCR/r9e2e-server.log" 2>&1 &
SRV_PID=$!
# Marionette's RecommendedPreferences change exactly what we measure; user
# values win over its default-branch values: restore production values.
# The OS API runs from floorp.mcp.enabled (dev user.js). Never set
# floorp.os.enabled: it also downloads and runs Floorp OS (Sapphillon).
if [ -f "$PJ" ]; then
  grep -v "$PROD_PREFS" "$PJ" > "$PJ.tmp"
  cat >> "$PJ.tmp" <<'EOF'
user_pref("focusmanager.testmode", false);
user_pref("widget.windows.window_occlusion_tracking.enabled", true);
user_pref("dom.ipc.processPriorityManager.enabled", true);
user_pref("dom.input_events.security.minNumTicks", 3);
user_pref("dom.input_events.security.minTimeElapsedInMS", 100);
EOF
  mv "$PJ.tmp" "$PJ"
else
  echo "!!! no prefs.js at $PJ"
fi
echo "=== start $(date)"
deno task -q dev-tool start 2>&1 | tail -3
for i in $(seq 1 90); do deno task -q dev-tool status 2>/dev/null | grep -qi "connected\|ok" && break; sleep 10; done
deno task -q dev-tool status 2>&1 | tail -2
sleep 15
echo "=== e2e $(date)"
E2E_BIG="$(cygpath -w "$BIG")" E2E_DROP="$(cygpath -w "$DROP")" E2E_OUT="$OUTP" \
  timeout 900 deno run -A --no-lock --config tools/r9-e2e/deno.json tools/r9-e2e/e2e.ts 2>&1 | tail -70
echo "=== server log"; cat "$SCR/r9e2e-server.log"
if [ -n "$R9_AFTER" ]; then echo "=== after: $R9_AFTER"; bash -c "$R9_AFTER"; fi
echo "=== done $(date)"
