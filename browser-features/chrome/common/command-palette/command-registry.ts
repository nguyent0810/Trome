// SPDX-License-Identifier: MPL-2.0

import {
  getAllGestureActions,
  getActionDescription,
  getActionDisplayName,
} from "../mouse-gesture/utils/gestures.ts";
import { fuzzySearch } from "./fuzzy.ts";
import { getJapaneseReadings } from "./utils/getJapaneseReadings.ts";
import { getEnglishGestureKeywords } from "./utils/getEnglishKeywords.ts";
import {
  onSegmenterReady,
  segmentTextForKeywords,
} from "./utils/budouxSegmenter.ts";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import i18next from "i18next";
import { getTabCommands, isTabCommand } from "./tab-provider.ts";
import {
  getConfig,
  isEnabled as isShortcutsEnabled,
} from "../keyboard-shortcut/config.ts";
import { shortcutIndex } from "./utils/shortcut-label.ts";
import {
  bookmarkSwitcherCommand,
  closedTabSwitcherCommand,
  closedWindowSwitcherCommand,
  historySwitcherCommand,
  openUrlCommand,
  searchWebCommand,
  reopenInContainerCommand,
  tabSwitcherCommand,
  isSplitWithTabAvailable,
  splitWithTabCommand,
} from "./multiInputCommand/index.ts";
import { searchHistory, isHistoryCommand } from "./history-provider.ts";
import { searchBookmarks, isBookmarkCommand } from "./bookmark-provider.ts";
import { getSocialCommands } from "./social/window-api.ts";
import { isAppCommand, SOCIAL_CATEGORY } from "./social/social-apps.ts";
import { getPageToolCommands } from "./page-tools/window-api.ts";
import { importBrowserDataCommand } from "./import-command.ts";
import { claudeCommands } from "./claude-commands.ts";
import type {
  CommandStepChoice,
  StepChoicesResult,
  CommandStep,
  PaletteCommand,
} from "./types.ts";

export type {
  CommandStepChoice,
  StepChoicesResult,
  CommandStep,
  PaletteCommand,
};

const ACTION_CATEGORY_MAP: Record<string, string> = {
  "gecko-back": "navigation",
  "gecko-forward": "navigation",
  "gecko-reload": "navigation",
  "gecko-force-reload": "navigation",
  "gecko-stop": "navigation",
  "gecko-open-home-page": "navigation",

  "gecko-close-tab": "tabs",
  "gecko-close-other-tabs": "tabs",
  "gecko-close-tabs-to-start": "tabs",
  "gecko-close-tabs-to-end": "tabs",
  "gecko-open-new-tab": "tabs",
  "gecko-duplicate-tab": "tabs",
  "gecko-reload-all-tabs": "tabs",
  "gecko-restore-last-tab": "tabs",
  "gecko-show-next-tab": "tabs",
  "gecko-show-previous-tab": "tabs",
  "gecko-show-previously-selected-tab": "tabs",
  "gecko-show-all-tabs-panel": "tabs",
  "gecko-mute-current-tab": "tabs",

  "gecko-zoom-in": "zoom",
  "gecko-zoom-out": "zoom",
  "gecko-reset-zoom": "zoom",

  "gecko-bookmark-this-page": "bookmarks",

  "gecko-save-page": "page",
  "gecko-print-page": "page",
  "gecko-show-source-of-page": "page",
  "gecko-show-page-info": "page",
  "gecko-open-screen-capture": "page",

  "gecko-search-in-this-page": "search",
  "gecko-show-next-search-result": "search",
  "gecko-show-previous-search-result": "search",
  "gecko-search-the-web": "search",

  "gecko-show-bookmark-sidebar": "sidebar",
  "gecko-show-history-sidebar": "sidebar",
  "gecko-show-synced-tabs-sidebar": "sidebar",
  "gecko-reverse-sidebar": "sidebar",
  "gecko-hide-sidebar": "sidebar",
  "gecko-toggle-sidebar": "sidebar",

  "gecko-scroll-up": "scrolling",
  "gecko-scroll-down": "scrolling",
  "gecko-scroll-right": "scrolling",
  "gecko-scroll-left": "scrolling",
  "gecko-scroll-to-top": "scrolling",
  "gecko-scroll-to-bottom": "scrolling",

  "gecko-restore-last-session": "history",
  "gecko-search-history": "history",
  "gecko-manage-history": "history",
  "gecko-forget-history": "history",
  "gecko-quick-forget-history": "history",

  "gecko-open-new-window": "window",
  "gecko-open-new-private-window": "window",
  "gecko-close-window": "window",
  "gecko-restore-last-window": "window",
  "gecko-quit-from-application": "window",

  "gecko-open-addons-manager": "tools",
  "gecko-open-migration-wizard": "tools",
  "gecko-enter-into-customize-mode": "tools",
  "gecko-open-task-manager": "tools",
  "gecko-send-with-mail": "tools",
  "gecko-enter-into-offline-mode": "tools",
  "gecko-open-sync-preferences": "tools",

  "gecko-open-downloads": "downloads",

  "gecko-workspace-next": "workspace",
  "gecko-workspace-previous": "workspace",

  "floorp-rest-mode": "floorp",
  "floorp-hide-user-interface": "floorp",
  "floorp-toggle-navigation-panel": "floorp",
  "floorp-toggle-zen-mode": "floorp",
  "floorp-toggle-command-palette": "floorp",
  "floorp-open-settings": "floorp",
  "floorp-open-hub": "floorp",

  "floorp-show-pip": "media",
  "floorp-toggle-share-mode": "floorp",
  "floorp-copy-page-url-as-markdown": "page",
};

const ACTION_KEYWORDS: Record<string, string[]> = {
  "gecko-back": ["back", "previous"],
  "gecko-forward": ["forward", "next"],
  "gecko-reload": ["refresh", "reload"],
  "gecko-force-reload": ["hard refresh", "hard reload", "skip cache"],
  "gecko-close-tab": ["close", "remove tab"],
  "gecko-close-other-tabs": [
    "close other",
    "close all other tabs",
    "close others",
  ],
  "gecko-close-tabs-to-start": [
    "close",
    "up",
    "close left",
    "close above",
    "close tabs to left",
    "close previous tabs",
  ],
  "gecko-close-tabs-to-end": [
    "close",
    "down",
    "close right",
    "close below",
    "close tabs to right",
    "close following tabs",
  ],
  "gecko-open-new-tab": ["new", "open tab", "create tab"],
  "gecko-duplicate-tab": ["clone", "copy tab"],
  "gecko-show-next-tab": ["next tab", "switch right"],
  "gecko-show-previous-tab": ["previous tab", "switch left"],
  "gecko-show-all-tabs-panel": ["list tabs", "tab list"],
  "gecko-mute-current-tab": ["mute", "silence", "audio"],
  "gecko-bookmark-this-page": ["bookmark", "favorite", "star"],
  "gecko-save-page": ["save", "download page"],
  "gecko-print-page": ["print"],
  "gecko-show-source-of-page": ["source", "view source", "html"],
  "gecko-show-page-info": ["page info", "info"],
  "gecko-open-screen-capture": [
    "screenshot",
    "capture",
    "screen",
    "chup man hinh",
    "chup anh",
    "anh man hinh",
  ],
  "gecko-search-in-this-page": ["find", "search page"],
  "gecko-search-the-web": ["web search", "search"],
  "gecko-toggle-sidebar": ["sidebar", "panel"],
  "gecko-scroll-to-top": ["top", "beginning"],
  "gecko-scroll-to-bottom": ["bottom", "end"],
  "gecko-open-addons-manager": ["addons", "extensions", "plugins"],
  "gecko-open-task-manager": ["task manager", "processes"],
  "gecko-forget-history": ["clear history", "delete history"],
  "gecko-restore-last-session": ["restore session", "recover"],
  "gecko-open-downloads": ["downloads"],
  "gecko-workspace-next": ["next workspace"],
  "gecko-workspace-previous": ["previous workspace"],
  "floorp-rest-mode": ["rest", "break"],
  "floorp-hide-user-interface": ["hide ui", "hide interface"],
  "floorp-toggle-zen-mode": [
    "zen",
    "focus",
    "distraction free",
    "compact",
    "compact mode",
    "che do gon",
    "gon",
    "an thanh cong cu",
    "an cot the",
  ],
  "floorp-toggle-command-palette": ["command palette", "palette", "command"],
  "floorp-open-settings": ["settings", "preferences", "options"],
  "floorp-open-hub": ["hub", "floorp hub", "settings", "preferences"],
  "floorp-show-pip": ["pip", "picture in picture", "mini player"],
  "floorp-toggle-share-mode": [
    "share",
    "share mode",
    "presentation",
    "screen share",
  ],
  "floorp-copy-page-url-as-markdown": [
    "copy",
    "markdown",
    "url",
    "title",
    "link",
    "obsidian",
  ],
  "gecko-enter-into-customize-mode": ["customize", "toolbar"],
  "gecko-quit-from-application": ["quit", "exit"],
};

/**
 * Mouse gesture actions listed here will be excluded from the command palette.
 * Useful for: dangerous operations, duplicates, or commands that are not appropriate
 * for the palette UI. This does NOT affect mouse gesture assignment — excluded
 * actions remain available in the gesture settings.
 */
const EXCLUDED_PALETTE_ACTIONS: ReadonlySet<string> = new Set([
  // Add action IDs here to exclude them from the command palette, e.g.:
  "floorp-toggle-command-palette", // This would be redundant to include in the palette
  "gecko-search-the-web", // This is already available as a step command, and may not work well as a gesture
]);

const cachedCommands: Record<string, PaletteCommand[]> = {};

type ChromeWindow = Window & { gBrowser?: typeof globalThis.gBrowser };

function isVerticalMode(win?: Window): boolean {
  const tabContainer = (win as ChromeWindow | undefined)?.gBrowser
    ?.tabContainer as (EventTarget & { verticalMode?: boolean }) | undefined;
  return !!tabContainer?.verticalMode;
}

function getActionDisplayNameByOrientation(
  actionId: string,
  win?: Window,
): string {
  const isVertical = isVerticalMode(win);
  if (!isVertical) {
    return getActionDisplayName(actionId);
  }

  const verticalLabel = getActionDisplayName(`${actionId}-vertical`);
  return verticalLabel !== `${actionId}-vertical`
    ? verticalLabel
    : getActionDisplayName(actionId);
}

function getActionDescriptionByOrientation(
  actionId: string,
  win?: Window,
): string {
  const isVertical = isVerticalMode(win);
  if (!isVertical) {
    return getActionDescription(actionId);
  }

  const verticalDescription = getActionDescription(`${actionId}-vertical`);
  return verticalDescription !== `${actionId}-vertical`
    ? verticalDescription
    : getActionDescription(actionId);
}

/**
 * Trome names for gesture actions whose Floorp name no longer fits: Zen mode
 * became compact mode ("Chế độ gọn"), which keeps the app rail in view.
 */
const TROME_ACTION_TEXT: Record<
  string,
  { label: [string, string]; description: [string, string] }
> = {
  "floorp-toggle-zen-mode": {
    label: ["commandPalette.trome.compactMode", "Toggle Compact Mode"],
    description: [
      "commandPalette.trome.compactModeDescription",
      "Hide the tab column and toolbars; point at the left or top edge to show them",
    ],
  },
};

function tromeText([key, defaultValue]: [string, string]): string {
  return i18next.t(key, { defaultValue });
}

let gestureCatalogueBuilds = 0;

/** How often this realm built the gesture catalogue (tests, measurements). */
export function getGestureCatalogueBuildCount(): number {
  return gestureCatalogueBuilds;
}

function buildGestureCommands(win?: Window): PaletteCommand[] {
  gestureCatalogueBuilds++;
  const gestureActions = getAllGestureActions();
  return gestureActions
    .filter((action) => !EXCLUDED_PALETTE_ACTIONS.has(action.name))
    .map((action) => {
      const trome = TROME_ACTION_TEXT[action.name];
      const label = trome
        ? tromeText(trome.label)
        : getActionDisplayNameByOrientation(action.name, win);
      const description = trome
        ? tromeText(trome.description)
        : getActionDescriptionByOrientation(action.name, win);
      return {
        id: action.name,
        label,
        description,
        category: ACTION_CATEGORY_MAP[action.name] ?? "tools",
        keywords: [
          ...(ACTION_KEYWORDS[action.name] ?? []),
          ...getJapaneseReadings(action.name),
          ...getEnglishGestureKeywords(action.name),
          ...segmentTextForKeywords(label),
          ...segmentTextForKeywords(description),
        ],
        fn: action.fn,
      };
    });
}

function buildStepCommands(win?: Window): PaletteCommand[] {
  return [
    bookmarkSwitcherCommand,
    closedTabSwitcherCommand,
    closedWindowSwitcherCommand,
    historySwitcherCommand,
    openUrlCommand,
    searchWebCommand,
    reopenInContainerCommand,
    tabSwitcherCommand,
    ...(isSplitWithTabAvailable(win) ? [splitWithTabCommand] : []),
  ];
}

export function getPaletteCommands(win?: Window): PaletteCommand[] {
  const orientationKey = isVerticalMode(win) ? "vertical" : "horizontal";
  if (!cachedCommands[orientationKey]) {
    cachedCommands[orientationKey] = buildGestureCommands(win);
  }
  const gestureCommands = cachedCommands[orientationKey];
  const tabCommands = win ? getTabCommands(win) : [];
  const stepCommands = buildStepCommands(win);
  // Sidebar apps and social actions: listed so recents and @prefix shortcuts
  // resolve them; the controller shows them in their own pinned group.
  const social = getSocialCommands(win);
  return [
    ...tabCommands,
    ...gestureCommands,
    ...getPageToolCommands(win),
    importBrowserDataCommand(),
    ...claudeCommands(),
    ...stepCommands,
    ...social.actions,
    ...social.apps,
  ];
}

export function searchCommands(query: string, win?: Window): PaletteCommand[] {
  const commands = getPaletteCommands(win);
  if (!query.trim()) return commands;
  // Sidebar apps and social actions rank in their own group (controller), so
  // they must not take places in the top 50 kept here.
  return fuzzySearch(
    query,
    commands.filter((c) => c.category !== SOCIAL_CATEGORY),
  );
}

export { isHistoryCommand, isBookmarkCommand, isTabCommand, isAppCommand };

/**
 * Search browsing history for the given query.
 */
export function searchHistoryCommands(
  query: string,
  limit: number = 10,
): Promise<PaletteCommand[]> {
  if (!query.trim()) return Promise.resolve([]);

  return searchHistory(query, limit);
}

/**
 * Search bookmarks for the given query.
 */
export function searchBookmarkCommands(
  query: string,
  limit: number = 10,
): Promise<PaletteCommand[]> {
  if (!query.trim()) return Promise.resolve([]);

  return searchBookmarks(query, limit);
}

export function getCommand(
  id: string,
  win?: Window,
): PaletteCommand | undefined {
  return getPaletteCommands(win).find((cmd) => cmd.id === id);
}

export function invalidateCache() {
  for (const key of Object.keys(cachedCommands)) {
    delete cachedCommands[key];
  }
}

/** The key bound to `actionId` in Settings › Keyboard shortcuts, if any. */
export function getShortcutForAction(actionId: string): string | null {
  if (isTabCommand(actionId) || isAppCommand(actionId)) return null;
  try {
    return shortcutIndex(getConfig(), isShortcutsEnabled()).get(actionId) ??
      null;
  } catch (err) {
    console.error("[CommandPalette]", "Failed to load keyboard shortcut config", err);
  }
  return null;
}

addI18nObserver(() => {
  invalidateCache();
});
// CJK keywords are segmented once Budoux arrives (imported on first use).
onSegmenterReady(() => invalidateCache());
