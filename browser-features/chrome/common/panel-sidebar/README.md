# Panel sidebar (social app rail)

Web apps (Zalo, Messenger, Gmail…) in panels beside the page, with unread counts
read from page titles. This note covers the Trome additions; see
`test/README.md` for the layout tests.

## Inbox ("Hộp Tin")

- Button at the top of the rail with the total unread of apps that are not
  silenced or held back by Focus. Alt+0 opens and closes it.
- The list is built only while open, from what the rail already knows
  (`utils/rail-snapshot.ts`, `utils/inbox-model.ts`). Sleeping apps are listed
  as asleep and are never woken.
- Alt+U opens the app whose unread arrived last, skipping silenced apps and apps
  Focus holds back.
- `window.floorpPanelSidebarOpenInbox()` opens it (New Tab uses this).

## Silencing an app ("Tắt âm và số đếm")

Pref `trome.panelSidebar.appMutes`, `{panelId: endEpochMs | null}`. A silenced
app has its sound off, leaves the Inbox and taskbar totals, and its rail badge
turns grey.

**Limit:** this does not stop the site's own system notifications. Web
notifications go through Gecko's C++ notification layer, which chrome JS cannot
intercept (overriding the alerts service contract does not reach the cached
service). The site's notification permission is left untouched, so the UI only
promises sound and count.

## Focus ("Tĩnh")

25/45/90 minutes, until turned off, or the weekly schedule. A status band at the
bottom of the page area shows the end time and how many messages arrived (rise
of unread counts, nothing is scanned). When it ends with messages waiting, the
Inbox opens once with a summary, without taking keyboard focus. Apps can be let
through (`trome.panelSidebar.focusAllowed`). One timer covers both Focus and
silence end times (`nextQuietChange`).

## Links to Peek

Links a panel page opens in a new tab with "noopener" go to Peek
(`window.gTromePeek`) when it is present and on; otherwise a tab opens as
before. Pages that keep their opener (`window.open` for sign-in, print or
download helpers) and named targets always get a real window
(`utils/panel-link-peek.ts`). Peek does not take a referrer or policy container
yet; the triggering principal and container are passed.
