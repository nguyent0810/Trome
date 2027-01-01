# Floorp OS API: Claude window, trusted input and uploads by path

Round 9 of Trome lets a local client (the Trome MCP server) work in the
running browser with the user's profile without taking the screen. All routes
take and return JSON and need `Authorization: Bearer <token>`. Errors are
`{ "error": string }` with a 4xx or 5xx status. Responses carry no
`Access-Control-Allow-Origin` header: web pages cannot call the API.

## Claude window

`POST /windows/claude` `{ "show"?: boolean }` returns
`{ "windowId", "created", "state" }`. It opens one browser window minimized,
without taking the OS foreground, or returns the open one. `show: true`
restores it without activating it. The window has `trome-claude-window` on
its root, a `Claude · ` title prefix and an amber frame. Its tabs never sleep
and the tray never shows or hides it. The user's window keeps its place in
the window order, so links from other apps never land in the Claude window.
The Claude window is not kept for the next session: at startup, windows
restored from it are closed when the user has a window of their own. When
the user closes their last window (and the tray does not keep it), the
Claude window closes first, so the user's window is the one restored.

`GET /windows` returns `[{ "windowId", "isClaude", "state", "tabCount",
"focused" }]`.

`POST /tabs/instances` also takes `windowId` (`"claude"`, `"user"` or a
`windowId`), `keepAlive` and `overlay`. With `windowId`, `overlay` defaults to
false and `keepAlive` to true in the Claude window. Without `windowId` the tab
opens in the user's window with the control overlay, as before. `POST
/tabs/attach` also takes `overlay` and `keepAlive`.

## Focus

Instances created with `windowId` (or attached with options) are never
focused: focusing took the foreground from the user, and the native click
and trusted input paths do not need it. Every `POST /tabs/instances/:id/*`
route accepts `"focus": true` to focus the instance first. Instances created
the old way (no `windowId`, or `/tabs/attach` without options) still focus
before each write action, as before.

## Trusted input

`POST /tabs/instances/:id/type` `{ "selector"?, "fingerprint"?, "text",
"mode"?: "trusted" | "ime" | "dom", "delayMs"?, "clear"?: boolean }` types
through `nsITextInputProcessor`. Key and input events have `isTrusted ===
true`, so React-controlled inputs and contenteditable editors update, also
while the window is minimized. `ime` commits the whole text at once. `dom` is
the old synthetic path. Without a target the focused element gets the text.

`POST /tabs/instances/:id/press` `{ "keys", "selector"?, "delayMs"? }` presses
chords such as `Control+A`, `Shift+Tab`, `Enter` or `Control+A Backspace`.
Unknown key names return 400.

## Files

`POST /tabs/instances/:id/upload-path` `{ "selector"?, "fingerprint"?,
"paths": string[] }` returns `{ "ok", "stage", "files": [{ "name", "size",
"type" }] }`. The parent creates each file with `File.createFromFileName`, so
only a blob reference crosses IPC: a 1 GB file attaches in milliseconds.
Paths must be absolute files. A file of unknown type gets
`application/octet-stream`. The target may be a file input, an element
containing one, or nothing (the first file input). `uploadFile` uses the same
path internally and keeps its API.

`POST /tabs/instances/:id/drop-files` takes the same body and fires
`dragenter`, `dragover` and `drop` with a `DataTransfer` holding the files.
`accepted` tells whether the target cancelled `dragover`.

## Keep-alive

`POST /tabs/instances/:id/keep-alive` `{ "enabled": boolean }` and `GET
/tabs/instances/:id/keep-alive`. Keep-alive sets `docShellIsActive` and
`remoteTab.priorityHint` on that tab only, and sets them again after the
window changes visibility, size mode or selected tab. The page stays
`visible` with normal timers and normal process priority. rAF and
IntersectionObserver still stop while the window is minimized.

## Waiting

`GET /browser/wait?event=<load|url|element|dialog|download-complete|unread-change>&instanceId=&pattern=&selector=&timeoutMs=`
returns `{ "matched": true, "event": {...} }` or `{ "matched": false }` at the
timeout (default 30 s, at most 120 s). If the client closes the connection
the wait stops at once. At most 16 waits run at a time; more get 429.

- `load` waits for the next top-level load to finish.
- `url` matches `pattern` now or at the next location change. `/re/flags` is
  a regular expression, a pattern with `*` is an anchored glob, anything else
  a substring.
- `element` needs `instanceId` and `selector`.
- `dialog` also matches a prompt that is already open.
- `download-complete` filters the URL or path by `pattern`.
- `unread-change` fires on the observer topic `trome-unread-changed`; its
  `data` string (JSON when possible) is returned as `event.data`.

## Privileged API

`TabManagerServices.attachToBrowser(browser, { overlay?, keepAlive? })`
returns an instanceId for any content `<browser>`, including one in a web
panel window. All per-instance routes then work on it.

Whenever an instance ends (destroyed, closed, its tab closed, or its
browser removed), the observer topic `trome-os-instance-destroyed` fires
with the instanceId as data.
