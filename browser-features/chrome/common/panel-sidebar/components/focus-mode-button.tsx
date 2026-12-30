/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { createSignal, For, Show } from "solid-js";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import {
  focusEndsAt,
  focusSchedule,
  isFocusMode,
  setFocusScheduleEnabled,
  startFocusFor,
  stopFocusMode,
  toggleFocusMode,
} from "../utils/focus-mode-state.ts";
import { describeScheduleDays, formatTime } from "../utils/focus-mode.ts";
import { FOCUS_QUICK_MINUTES } from "../utils/focus-session.ts";
import { formatClock } from "../utils/inbox-format.ts";

const BUTTON_ID = "panel-sidebar-focus-mode";
const MENU_ID = "panel-sidebar-focus-mode-menu";

const getTexts = () => ({
  on: i18next.t("panelSidebar.focusMode.tooltipOn"),
  off: i18next.t("panelSidebar.focusMode.tooltipOff"),
  toggle: i18next.t("panelSidebar.focusMode.toggle"),
  untilOff: i18next.t("panelSidebar.focusMode.untilOff"),
  heading: i18next.t("panelSidebar.focusMode.pickHeading"),
});

/** Short weekday names in the UI language, Sunday first. */
function weekdayNames(): string[] {
  const format = new Intl.DateTimeFormat(i18next.language || undefined, {
    weekday: "short",
  });
  // 2027-01-03 is a Sunday.
  return Array.from(
    { length: 7 },
    (_, day) => format.format(new Date(2027, 0, 3 + day)),
  );
}

const scheduleLabel = () =>
  i18next.t("panelSidebar.focusMode.schedule", {
    days: describeScheduleDays(focusSchedule().days, {
      everyDay: i18next.t("panelSidebar.focusMode.days.everyDay"),
      weekdays: i18next.t("panelSidebar.focusMode.days.weekdays"),
      weekend: i18next.t("panelSidebar.focusMode.days.weekend"),
      names: weekdayNames(),
    }),
    start: formatTime(focusSchedule().start),
    end: formatTime(focusSchedule().end),
  });

/** "End Focus (until 17:15)" while on. */
const stopLabel = () => {
  const until = focusEndsAt();
  return until === null
    ? i18next.t("panelSidebar.focusMode.stop")
    : i18next.t("panelSidebar.focusMode.stopUntil", {
      time: formatClock(until),
    });
};

function focusMenu(): XULPopupElement | null {
  return document?.getElementById(MENU_ID) as unknown as XULPopupElement | null;
}

/**
 * Open the 25/45/90-minute picker at the leaf button (Alt+M). False when
 * the button is not on screen, so the caller can fall back to a toggle.
 */
export function openFocusPicker(): boolean {
  const button = document?.getElementById(BUTTON_ID);
  const menu = focusMenu();
  if (!button || !menu || !button.checkVisibility?.()) return false;
  menu.openPopup(button, "before_start", 0, 0, false, false);
  return true;
}

/**
 * Bottom-of-rail leaf ("Tĩnh"). Off: the click offers 25, 45 or 90 minutes,
 * until turned off, or the weekly schedule. On: the click ends it.
 */
export function FocusModeButton() {
  const [texts, setTexts] = createSignal(getTexts());
  addI18nObserver(() => setTexts(getTexts()));
  const tooltip = () => {
    if (!isFocusMode()) return texts().off;
    const until = focusEndsAt();
    return until === null ? texts().on : i18next.t(
      "panelSidebar.focusMode.tooltipOnUntil",
      { time: formatClock(until) },
    );
  };
  // Re-read on language change as well as on schedule change.
  const scheduleText = () => {
    texts();
    return scheduleLabel();
  };
  const minutesLabel = (minutes: number) => {
    texts();
    return i18next.t("panelSidebar.focusMode.forMinutes", { minutes });
  };

  return (
    <>
      <xul:toolbarbutton
        id={BUTTON_ID}
        class="panel-sidebar-panel"
        data-focus={isFocusMode()}
        aria-pressed={isFocusMode()}
        aria-haspopup="menu"
        tooltiptext={tooltip()}
        aria-label={tooltip()}
        context={MENU_ID}
        onCommand={() => {
          if (isFocusMode()) stopFocusMode();
          else openFocusPicker();
        }}
      />
      <xul:menupopup id={MENU_ID}>
        <Show
          when={isFocusMode()}
          fallback={
            <>
              <xul:menuitem
                id="panel-sidebar-focus-mode-menu-heading"
                label={texts().heading}
                disabled={true}
              />
              <For each={FOCUS_QUICK_MINUTES}>
                {(minutes) => (
                  <xul:menuitem
                    class="panel-sidebar-focus-minutes"
                    data-minutes={minutes}
                    label={minutesLabel(minutes)}
                    onCommand={() => startFocusFor(minutes)}
                  />
                )}
              </For>
              <xul:menuitem
                id="panel-sidebar-focus-mode-menu-toggle"
                label={texts().untilOff}
                onCommand={() => toggleFocusMode()}
              />
            </>
          }
        >
          <xul:menuitem
            id="panel-sidebar-focus-mode-menu-stop"
            label={(texts(), stopLabel())}
            onCommand={() => stopFocusMode()}
          />
        </Show>
        <xul:menuseparator />
        <xul:menuitem
          id="panel-sidebar-focus-mode-menu-schedule"
          type="checkbox"
          checked={focusSchedule().enabled || undefined}
          label={scheduleText()}
          onCommand={() => setFocusScheduleEnabled(!focusSchedule().enabled)}
        />
      </xul:menupopup>
    </>
  );
}
