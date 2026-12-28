/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { createSignal } from "solid-js";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import {
  focusSchedule,
  isFocusMode,
  setFocusScheduleEnabled,
  toggleFocusMode,
} from "../utils/focus-mode-state.ts";
import { formatTime } from "../utils/focus-mode.ts";

const getTexts = () => ({
  on: i18next.t("panelSidebar.focusMode.tooltipOn"),
  off: i18next.t("panelSidebar.focusMode.tooltipOff"),
  toggle: i18next.t("panelSidebar.focusMode.toggle"),
});

const scheduleLabel = () =>
  i18next.t("panelSidebar.focusMode.schedule", {
    start: formatTime(focusSchedule().start),
    end: formatTime(focusSchedule().end),
  });

/** Bottom-of-rail switch for focus mode; right-click sets the schedule. */
export function FocusModeButton() {
  const [texts, setTexts] = createSignal(getTexts());
  addI18nObserver(() => setTexts(getTexts()));
  const tooltip = () => isFocusMode() ? texts().on : texts().off;
  // Re-read on language change as well as on schedule change.
  const scheduleText = () => {
    texts();
    return scheduleLabel();
  };

  return (
    <>
      <xul:toolbarbutton
        id="panel-sidebar-focus-mode"
        class="panel-sidebar-panel"
        data-focus={isFocusMode()}
        aria-pressed={isFocusMode()}
        tooltiptext={tooltip()}
        aria-label={tooltip()}
        context="panel-sidebar-focus-mode-menu"
        onCommand={() => toggleFocusMode()}
      />
      <xul:menupopup id="panel-sidebar-focus-mode-menu">
        <xul:menuitem
          id="panel-sidebar-focus-mode-menu-toggle"
          type="checkbox"
          checked={isFocusMode() || undefined}
          label={texts().toggle}
          onCommand={() => toggleFocusMode()}
        />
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
