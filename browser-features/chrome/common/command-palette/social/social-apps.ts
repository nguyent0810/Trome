// SPDX-License-Identifier: MPL-2.0

/**
 * Sidebar apps in the command palette: the `@a` provider, the social actions
 * ("Jump to unread messages", "Add an account for…", ...) and how both rank.
 *
 * Everything here is pure: the rail is reached through a `SocialRailApi`
 * and text through `SocialStrings`, so tests need neither a window nor a
 * locale. `rail-api.ts` binds them to the real window.
 */

import { fuzzyScore } from "../fuzzy.ts";
import { SERVICE_CATALOG } from "../../panel-sidebar/utils/service-catalog.ts";
import type { PanelRailEntry } from "../../panel-sidebar/utils/type.ts";
import type {
  CommandStepChoice,
  PaletteCommand,
  SocialRailApi,
  SocialStrings,
} from "../types.ts";

export type { SocialRailApi, SocialStrings };

/** Category of every sidebar app and social action row. */
export const SOCIAL_CATEGORY = "social";

const APP_COMMAND_PREFIX = "__app__";
const STRICT_WORD_SCORE = 50;
/** Shorter unprefixed queries pin no sidebar app or action. */
export const MIN_GLOBAL_QUERY_LENGTH = 2;

export const JUMP_TO_UNREAD_ID = "trome-jump-to-unread";
export const TOGGLE_FOCUS_ID = "trome-toggle-focus-mode";
export const ADD_ACCOUNT_ID = "trome-add-account";
export const OPEN_CATALOG_ID = "trome-open-app-catalog";
export const SLEEP_ALL_ID = "trome-sleep-all-apps";
export const SLEEP_CHATS_ID = "trome-sleep-chat-apps";
/** Answer of the confirmation step that sleeps chat apps. */
const CONFIRM_YES = "yes";

/**
 * Built-in chrome icons, so action rows line up with app rows and nothing is
 * fetched. Symbolic: CommandItem fills them with the text colour.
 */
export const ACTION_ICONS = {
  jump: "chrome://browser/skin/notification-icons/desktop-notification.svg",
  focus:
    "chrome://browser/skin/notification-icons/desktop-notification-blocked.svg",
  addAccount: "chrome://browser/skin/login.svg",
  catalog: "chrome://global/skin/icons/plus.svg",
  sleep: "chrome://global/skin/icons/moon.svg",
} as const;

export function isAppCommand(id: string): boolean {
  return id.startsWith(APP_COMMAND_PREFIX);
}

/** "Nhảy tới tin chưa đọc" -> "Nhay toi tin chua doc", for typing without marks. */
export function foldDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/** Catalog name for the app's host ("Zalo"), else the host without "www.". */
export function appName(entry: PanelRailEntry): string {
  const host = hostOf(entry.url);
  if (!host) return entry.url;
  const service = SERVICE_CATALOG.find((s) => s.hosts.includes(host));
  return service?.name ?? host.replace(/^www\./, "");
}

/** App names that more than one rail entry shares (two Zalo accounts). */
function sharedNames(entries: readonly PanelRailEntry[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const entry of entries) {
    const name = appName(entry);
    if (seen.has(name)) shared.add(name);
    seen.add(name);
  }
  return shared;
}

/**
 * "Zalo" alone; with two accounts, "Zalo" for the preset one and
 * "Zalo · Zalo 2" for the other. The account shows in the description anyway.
 */
function appLabel(entry: PanelRailEntry, shared: ReadonlySet<string>): string {
  const name = appName(entry);
  return shared.has(name) && entry.container && entry.container !== name
    ? `${name} · ${entry.container}`
    : name;
}

function hasUnread(
  entry: { unreadCount: number; unreadDot: boolean },
): boolean {
  return entry.unreadCount > 0 || entry.unreadDot;
}

/** More unread first; a dot counts below any number. Stable otherwise. */
function compareUnread(
  a: { count: number; dot: boolean } | undefined,
  b: { count: number; dot: boolean } | undefined,
): number {
  const weight = (badge: { count: number; dot: boolean } | undefined) =>
    badge ? (badge.count > 0 ? badge.count + 1 : badge.dot ? 1 : 0) : 0;
  return weight(b) - weight(a);
}

export function buildAppCommands(
  entries: readonly PanelRailEntry[],
  open: (panelId: string) => void,
  strings: SocialStrings,
): PaletteCommand[] {
  const shared = sharedNames(entries);
  return entries.map((entry) => {
    const name = appName(entry);
    const host = hostOf(entry.url) ?? "";
    const account = entry.container || host;
    return {
      id: `${APP_COMMAND_PREFIX}${entry.id}`,
      label: appLabel(entry, shared),
      description: strings.appDescription(account, !entry.loaded),
      category: SOCIAL_CATEGORY,
      keywords: [name, host, entry.url, entry.container, entry.title].filter(
        Boolean,
      ),
      badge: { count: entry.unreadCount, dot: entry.unreadDot },
      iconUrl: entry.url ? `page-icon:${entry.url}` : undefined,
      fn: () => open(entry.id),
    };
  });
}

/**
 * "browse" (`@a`): every match, loose subsequences included; an empty query
 * lists all apps, unread first. "global" (no prefix): only real matches, so
 * a stray app never crowds out the command being typed.
 */
export function rankApps(
  query: string,
  commands: readonly PaletteCommand[],
  mode: "browse" | "global",
): PaletteCommand[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [...commands].sort((a, b) => compareUnread(a.badge, b.badge));
  }
  return scoreAndSort(trimmed, commands, mode === "global");
}

function scoreAndSort(
  query: string,
  commands: readonly PaletteCommand[],
  strict: boolean,
): PaletteCommand[] {
  // fuzzyScore per word: label 60+, keyword 50+, description 30+, loose
  // subsequence a point per letter. Strict (no prefix) scores an app by its
  // name only and an action by its label and keywords, so "co" or "om" does
  // not pin every app whose URL ends in ".com", nor "zalo" the catalog
  // action that mentions Zalo in its description.
  const words = query.split(/\s+/).filter(Boolean).length;
  const minScore = strict ? STRICT_WORD_SCORE * words : 1;
  const target = (command: PaletteCommand): PaletteCommand =>
    strict
      ? {
        ...command,
        description: "",
        keywords: isAppCommand(command.id) ? [] : command.keywords,
      }
      : command;
  return commands
    .map((command) => ({ command, score: fuzzyScore(query, target(command)) }))
    .filter(({ score }) => score >= minScore)
    .sort((a, b) =>
      b.score - a.score || compareUnread(a.command.badge, b.command.badge)
    )
    .map(({ command }) => command);
}

/** The app with the most unread messages, then one with a dot; rail order breaks ties. */
export function pickUnreadApp(
  entries: readonly PanelRailEntry[],
): string | null {
  let best: PanelRailEntry | null = null;
  for (const entry of entries) {
    if (!hasUnread(entry)) continue;
    if (
      !best ||
      compareUnread(
          { count: entry.unreadCount, dot: entry.unreadDot },
          { count: best.unreadCount, dot: best.unreadDot },
        ) < 0
    ) {
      best = entry;
    }
  }
  return best?.id ?? null;
}

function action(
  id: string,
  icon: string,
  label: string,
  description: string,
  englishKeywords: string[],
  fn: PaletteCommand["fn"],
): PaletteCommand {
  return {
    id,
    label,
    description,
    iconUrl: icon,
    category: SOCIAL_CATEGORY,
    keywords: [
      ...englishKeywords,
      foldDiacritics(label),
    ],
    fn,
  };
}

/** Social actions the rail supports right now, in display order. */
export function buildSocialActions(
  api: SocialRailApi,
  strings: SocialStrings,
): PaletteCommand[] {
  const entries = api.snapshot();
  const target = pickUnreadApp(entries);
  const targetEntry = entries.find((entry) => entry.id === target);
  const actions: PaletteCommand[] = [
    action(
      JUMP_TO_UNREAD_ID,
      ACTION_ICONS.jump,
      strings.jumpToUnread,
      targetEntry
        ? strings.jumpToUnreadTarget(
          appLabel(targetEntry, sharedNames(entries)),
          targetEntry.unreadCount,
        )
        : strings.noUnread,
      ["unread", "messages", "inbox", "notifications", "apps"],
      () => {
        const id = pickUnreadApp(api.snapshot());
        if (id) api.open(id);
      },
    ),
  ];

  const { toggleFocusMode, addAccount, showCatalog, sleepAll, sleepAllChats } =
    api;
  if (toggleFocusMode) {
    actions.push(action(
      TOGGLE_FOCUS_ID,
      ACTION_ICONS.focus,
      strings.toggleFocus,
      strings.toggleFocusDescription,
      ["focus", "do not disturb", "mute", "quiet", "badges"],
      () => toggleFocusMode(),
    ));
  }
  if (addAccount) {
    actions.push({
      ...action(
        ADD_ACCOUNT_ID,
        ACTION_ICONS.addAccount,
        strings.addAccount,
        strings.addAccountDescription,
        ["add account", "second account", "container", "sign in", "apps"],
        (_win, args) => {
          if (args?.app) addAccount(args.app);
        },
      ),
      steps: [{
        id: "app",
        label: strings.addAccountStepLabel,
        placeholder: strings.addAccountStepPlaceholder,
        choicesLoader: () => Promise.resolve(appChoices(api.snapshot())),
      }],
    });
  }
  if (showCatalog) {
    actions.push(action(
      OPEN_CATALOG_ID,
      ACTION_ICONS.catalog,
      strings.openCatalog,
      strings.openCatalogDescription,
      ["catalog", "add app", "apps", "services", "add panel"],
      () => showCatalog(),
    ));
  }
  if (sleepAll) {
    actions.push(action(
      SLEEP_ALL_ID,
      ACTION_ICONS.sleep,
      strings.sleepAll,
      strings.sleepAllDescription,
      ["sleep", "unload", "free memory", "ram", "apps"],
      () => {
        sleepAll();
      },
    ));
  }
  if (sleepAllChats) {
    // Chat apps asleep send no notifications until reopened: ask first,
    // with the safe answer selected.
    actions.push({
      ...action(
        SLEEP_CHATS_ID,
        ACTION_ICONS.sleep,
        strings.sleepChats,
        strings.sleepChatsDescription,
        ["sleep", "chat", "unload", "free memory", "ram", "apps", "all"],
        (_win, args) => {
          if (args?.confirm === CONFIRM_YES) sleepAllChats();
        },
      ),
      steps: [{
        id: "confirm",
        label: strings.sleepChatsConfirmLabel,
        placeholder: strings.sleepChatsConfirmPlaceholder,
        choices: [
          { label: strings.sleepChatsConfirmNo, value: "no" },
          { label: strings.sleepChatsConfirmYes, value: CONFIRM_YES },
        ],
      }],
    });
  }
  return actions;
}

function appChoices(entries: readonly PanelRailEntry[]): CommandStepChoice[] {
  const shared = sharedNames(entries);
  return entries.map((entry) => ({
    label: appLabel(entry, shared),
    value: entry.id,
    description: hostOf(entry.url) ?? entry.url,
  }));
}

export interface SocialGroupOptions {
  /** Most rows to show. */
  limit: number;
  /** Ids already listed elsewhere (e.g. under "Recently used"). */
  excludeIds?: ReadonlySet<string>;
}

/**
 * The sidebar-apps group of the unprefixed palette, shown above other
 * categories. Empty query: "Jump to unread messages" and the apps with unread
 * messages, nothing when all is read. Otherwise: apps and actions that match
 * well, best first.
 */
export function buildSocialGroup(
  query: string,
  apps: readonly PaletteCommand[],
  actions: readonly PaletteCommand[],
  options: SocialGroupOptions,
): PaletteCommand[] {
  const keep = (command: PaletteCommand) =>
    !options.excludeIds?.has(command.id);
  const limit = Math.max(0, options.limit);
  const trimmed = query.trim();
  if (!trimmed) {
    const unread = rankApps(
      "",
      apps.filter((app) =>
        app.badge && hasUnread({
          unreadCount: app.badge.count,
          unreadDot: app.badge.dot,
        })
      ),
      "browse",
    );
    if (unread.length === 0) return [];
    const jump = actions.filter((a) => a.id === JUMP_TO_UNREAD_ID);
    return [...jump, ...unread].filter(keep).slice(0, limit);
  }
  if (trimmed.replace(/\s+/g, "").length < MIN_GLOBAL_QUERY_LENGTH) return [];
  return scoreAndSort(trimmed, [...apps, ...actions], true)
    .filter(keep)
    .slice(0, limit);
}
