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

- **Esc**: close. Esc is only taken while the sheet is open, so callers that
  close their own layers on Esc should check `isPeekOpen()` first
  (order: Peek → Hộp Tin → panel).
- **Ctrl+Enter** / "Mở thành thẻ": open the page in a new tab (same
  container) and close the sheet. The page loads again in the tab: moving a
  docshell into a tab without reloading needs Tabbrowser's private
  progress-filter bookkeeping; a raw `swapDocShells` left the tab unable to
  close (tested on runtime 162).
- "Chia đôi": move the page into a new tab split beside the current tab
  (Firefox split view). If the current tab is already split, it just opens
  as a tab.

## Alt+Click

`browser-features/modules/actors/NRPeekLink{Child,Parent}.sys.mts` take a
trusted Alt+left click on an http(s) link in a normal web page and open it
here. Plain clicks are untouched. The parent re-checks the URL with the
page's principal and keeps the page's container; a private window's sheet
is private like the window.
