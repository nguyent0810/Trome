# Peek ("Ghé xem")

Shows a link in a floating sheet over the page area, so the user can look at
it without leaving the current page or chat app. One sheet per window; opening
another link replaces its page. Closing removes the sheet and its `<browser>`
(the page is destroyed, nothing is kept in memory). Nothing is created until
the first use.

## API for other features

```ts
import { closePeek, isPeekOpen, openPeek } from "#features-chrome/common/peek/api.ts";

// Returns false when Peek is switched off (pref `trome.peek.enabled`) or the
// URL is not http(s). Then open a tab as before.
if (!openPeek(url, { userContextId, sourceLabel: "Zalo" })) {
  openTrustedLinkIn(url, "tab", { userContextId });
}
```

Options (all optional):

| Option | Meaning |
|---|---|
| `userContextId` | Container to load in. Pass the app/panel's container so the right account is used. Default: the current tab's. |
| `triggeringPrincipal` | Principal of the document the link came from. Default: a null principal (can load http(s) only). |
| `sourceLabel` | Shown in the bar as "· mở từ …". |

The functions act on the calling window (`globalThis`); pass a window as the
last argument to target another one. The same API is published per window as
`window.gTromePeek` (`openPeek`, `closePeek`, `isPeekOpen`) for code that
cannot import the module, such as the `NRPeekLink` actor.

## Keys and buttons

Keys belong to Peek only while focus is inside the sheet (its bar or its
page). Esc and Ctrl+Enter in the urlbar or the main page work as before.
When the page inside Peek has focus it sees the key first (Gecko reply
event); if it uses Esc itself (its own dialog, for example), Peek stays open.

- **Esc**: close. Callers that close their own layers on Esc should check
  `isPeekOpen()` first (order: Peek → Hộp Tin → panel).
- **Ctrl+Enter** / "Mở thành thẻ": open the page in a new tab (same
  container) and close the sheet. The URL is loaded again with a GET, so a
  page that was the result of a form POST is not kept. The load uses the
  page's own principal and policy container (a null principal while nothing
  has loaded yet), never the system principal. If the page has left http(s)
  (error page, data: …) nothing happens. Moving the docshell instead of
  reloading needs Tabbrowser's private progress-filter bookkeeping; a raw
  `swapDocShells` left the tab unable to close (runtime 162).
- "Chia đôi": the same, then split beside the current tab (Firefox split
  view). If the current tab is already split, it just opens as a tab.

## Alt+Click

`browser-features/modules/actors/NRPeekLink{Child,Parent}.sys.mts`, rules in
`NRPeekLinkPolicy.ts`:

- The child listens in the bubble phase at the window root, after the page's
  handlers: a page that handles the click keeps it. It takes only a trusted
  plain Alt+left click on an http(s) link, not `<a download>`, not in a
  sandboxed frame without `allow-popups`, and only while the pref is on.
- The parent ignores the message (no fallback) unless it comes from the
  selected tab's browser or the Peek browser, with a transient user
  activation, for an http(s) URL the page may load. The page loads with the
  clicking document's principal and container; a private window's sheet is
  private like the window.

## Limits

- The sheet has no tab, so tab-modal prompts (alert/confirm, HTTP auth,
  permission doorhangers) are not supported in it yet. Use "Mở thành thẻ"
  for pages that need them.
- `aria-modal` is set, but there is no focus trap yet.
