// SPDX-License-Identifier: MPL-2.0

import type { CommandPaletteController } from "./controller.ts";
import type { PanelRailEntry } from "../panel-sidebar/utils/type.ts";

export interface CommandPaletteWindow extends Window {
  __commandPaletteControllerAttached?: boolean;
}

export interface CommandPaletteContentProps {
  controller: CommandPaletteController;
}

/** Firefox may return url as a string, URL object, or nsIURI */
export type UrlLike = string | { href: string } | { spec: string };

export interface BookmarkItem {
  guid: string;
  title: string | null;
  url: UrlLike | null;
  type: number;
  parentGuid: string;
  dateAdded: number | null;
  lastModified: number | null;
}

export interface PlacesBookmarks {
  search(query: string): Promise<BookmarkItem[]>;
  getRecent(numberOfItems: number): Promise<BookmarkItem[]>;
  TYPE_BOOKMARK: number;
}

export interface PlacesUtilsModule {
  PlacesUtils: {
    bookmarks: PlacesBookmarks;
  } & {
    history: PlacesHistory;
  };
}

export interface PlacesHistory {
  getNewQuery(): NavHistoryQuery;
  getNewQueryOptions(): NavHistoryQueryOptions;
  executeQuery(
    query: NavHistoryQuery,
    options: NavHistoryQueryOptions,
  ): HistoryQueryResult;
}

export interface NavHistoryQuery {
  searchTerms: string;
  beginTime: number;
  endTime: number;
}

export interface NavHistoryQueryOptions {
  sortingMode: number;
  maxResults: number;
}

// --- History Provider Types ---

export interface ChromeWindow extends Window {
  gBrowser?: {
    selectedBrowser?: { contentPrincipal?: unknown };
    selectedTab?: unknown;
    loadURI?(uri: nsIURI, options: { triggeringPrincipal?: unknown }): void;
    addTab?(uri: string, options: Record<string, unknown>): unknown;
  };
}

export interface HistoryResultNode {
  uri: string;
  title: string;
  accessCount: number;
}

export interface HistoryQueryResult {
  root: HistoryContainer;
}

export interface HistoryContainer {
  containerOpen: boolean;
  childCount: number;
  getChild(index: number): HistoryResultNode;
}

// --- Command Palette Types ---

export interface CommandStepChoice {
  /** Display label shown to the user */
  label: string;
  /** Actual value passed to the command function */
  value: string;
  /** Optional description shown below the label */
  description?: string;
}

export interface StepChoicesResult {
  choices: CommandStepChoice[];
  /** Index of the choice to select by default when the step loads. */
  defaultIndex?: number;
  /** Whether more choices can be loaded via loadMore. */
  hasMore?: boolean;
  /** Load more choices and return the newly loaded choices with updated hasMore flag. */
  loadMore?: () => Promise<{ choices: CommandStepChoice[]; hasMore: boolean }>;
}

export interface CommandStep {
  id: string;
  label: string;
  placeholder: string;
  /**
   * Decide whether this step participates in the current command flow.
   * The predicate is re-evaluated after each saved input so later steps can
   * depend on earlier answers.
   */
  shouldInclude?: (
    args: Readonly<Record<string, string>>,
    win: Window,
  ) => boolean;
  /**
   * Validate user input for this step.
   * Return `true` to pass, or a string error message to display.
   * Omit to skip validation.
   */
  validate?: (input: string) => boolean | string;
  /**
   * Static predefined choices for this step.
   */
  choices?: CommandStepChoice[];
  /**
   * Dynamic choices loader. Called when entering this step.
   * If both `choices` and `choicesLoader` are defined, `choices` takes priority.
   * Use this for choices that need to be fetched asynchronously (e.g., search engines).
   */
  choicesLoader?: (
    win: Window,
    args: Readonly<Record<string, string>>,
  ) => Promise<CommandStepChoice[] | StepChoicesResult>;
}

/** Unread state shown beside a command, as the sidebar rail shows it. */
export interface CommandBadge {
  count: number;
  dot: boolean;
}

export interface PaletteCommand {
  id: string;
  label: string;
  description: string;
  category: string;
  keywords: string[];
  fn: (win: Window, args?: Record<string, string>) => void;
  /** If defined, the palette will prompt the user for each step before executing fn. */
  steps?: CommandStep[];
  /** Unread messages of a sidebar app (`@a` results). */
  badge?: CommandBadge;
  /** Icon URL, e.g. `page-icon:` of a sidebar app. */
  iconUrl?: string;
  /**
   * Keyboard action whose key the row shows, when it differs from `id`
   * (a sidebar app shows its Alt+n).
   */
  shortcutActionId?: string;
}

/** User-defined @prefix shortcut that aliases an existing palette command. */
export interface CommandPaletteShortcut {
  prefix: string;
  commandId: string;
}

/** Command metadata cached for the settings page's command picker. */
export interface SelectableCommand {
  id: string;
  label: string;
  category: string;
}

// --- Sidebar apps (social) ---

/**
 * What the palette uses of the sidebar rail's window API. Optional members
 * are absent when the rail does not publish them; their actions are hidden.
 */
export interface SocialRailApi {
  snapshot(): PanelRailEntry[];
  open(panelId: string): boolean;
  toggleFocusMode?(): void;
  addAccount?(panelId: string): boolean;
  showCatalog?(): void;
  /** Unloads sleeping-eligible apps; returns how many were unloaded. */
  sleepAll?(): number;
  /** Same, chat apps (kept running) included; confirm with the user first. */
  sleepAllChats?(): number;
  /** Opens the Inbox ("Hộp Tin"). */
  openInbox?(): void;
  /** Opens the app whose unread arrived last; false when nothing is unread. */
  jumpToLatestUnread?(): boolean;
  isFocusMode?(): boolean;
  startFocus?(minutes: number): void;
  stopFocus?(): void;
  /** Mutes an app for "hour", "morning" (7:00) or "forever". */
  muteApp?(panelId: string, duration: string): boolean;
  unmuteApp?(panelId: string): boolean;
}

/** Localized text for sidebar app commands, injected so logic stays pure. */
export interface SocialStrings {
  appDescription(account: string, asleep: boolean): string;
  jumpToUnread: string;
  jumpToUnreadTarget(name: string, count: number): string;
  noUnread: string;
  toggleFocus: string;
  toggleFocusDescription: string;
  addAccount: string;
  addAccountDescription: string;
  addAccountStepLabel: string;
  addAccountStepPlaceholder: string;
  openCatalog: string;
  openCatalogDescription: string;
  sleepAll: string;
  sleepAllDescription: string;
  sleepChats: string;
  sleepChatsDescription: string;
  sleepChatsConfirmLabel: string;
  sleepChatsConfirmPlaceholder: string;
  sleepChatsConfirmYes: string;
  sleepChatsConfirmNo: string;
  /** Inbox, quick focus and mute actions; absent: those rows are hidden. */
  inbox?: SocialInboxStrings;
}

export interface SocialInboxStrings {
  openInbox: string;
  openInboxDescription: string;
  jumpLatest: string;
  jumpLatestDescription: string;
  focusFor(minutes: number): string;
  focusForDescription: string;
  endFocus: string;
  endFocusDescription: string;
  muteApp: string;
  muteAppDescription: string;
  muteStepApp: string;
  muteStepAppPlaceholder: string;
  muteStepDuration: string;
  muteStepDurationPlaceholder: string;
  muteHour: string;
  muteMorning: string;
  muteForever: string;
  unmute: string;
}

// --- Page tools (Trome) ---

/** Palette rows that drive Gecko's own page tools. */
export type PageToolId =
  | "trome-tab-note"
  | "trome-reader-view"
  | "trome-translate-vi"
  | "trome-pop-out";

/**
 * What the palette needs to know about the selected tab and the sidebar app
 * to decide which page tools apply, read once when the palette opens.
 */
export interface PageToolState {
  /** Firefox Tab Notes are on (`browser.tabs.notes.enabled`). */
  notesEnabled: boolean;
  /** The selected tab has a canonical URL a note can attach to. */
  noteEligible: boolean;
  /** Reader View found an article on the page. */
  readerArticle: boolean;
  /** The page is shown in Reader View right now. */
  inReader: boolean;
  /** Translations are on and the engine runs on this machine. */
  translationsEnabled: boolean;
  /** A top-level web page Translations may translate (no PDF, no about:). */
  translatable: boolean;
  /** The page's language when already detected, else null. */
  pageLanguage: string | null;
  /** The language the page is translated to right now, else null. */
  translatedTo: string | null;
  /** The sidebar rail publishes `floorpPanelSidebarPopOut`. */
  panelPopOut: boolean;
  /** Focus was inside the sidebar app when the palette opened. */
  panelFocused: boolean;
  /** A sidebar app is shown beside the page. */
  panelShown: boolean;
  /** Firefox Mini Window is on (`browser.mini-window.enabled`). */
  miniWindow: boolean;
  /** The selected tab is a web page that can move to a Mini Window. */
  tabPoppable: boolean;
}

/** One page tool to offer, with what running it will do. */
export type PageToolPlan =
  | { id: "trome-tab-note" }
  | { id: "trome-reader-view"; action: "enter" | "exit" }
  | { id: "trome-translate-vi"; action: "translate" | "restore" }
  | { id: "trome-pop-out"; target: "panel" | "tab" };
