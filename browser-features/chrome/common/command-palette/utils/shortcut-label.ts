// SPDX-License-Identifier: MPL-2.0

import type {
  KeyboardShortcutConfig,
  ShortcutConfig,
} from "../../keyboard-shortcut/type.ts";

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Space: "Space",
  " ": "Space",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Escape: "Esc",
  Delete: "Del",
};

function keyName(key: string): string {
  const code = /^(?:Key|Digit|Numpad)(.)$/.exec(key);
  if (code) return code[1].toUpperCase();
  return KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Firefox's `AppConstants.platform`, read lazily ("win" outside Firefox). */
function currentPlatform(): string {
  try {
    return ChromeUtils.importESModule(
      "resource://gre/modules/AppConstants.sys.mjs",
    ).AppConstants.platform;
  } catch {
    return "win";
  }
}

function metaName(platform: string): string {
  if (platform === "win") return "Win";
  if (platform === "macosx") return "Cmd";
  return "Meta";
}

/** "Alt+K" for `{ key: "KeyK", alt }`; modifiers in Firefox's menu order. */
export function formatShortcut(
  shortcut: ShortcutConfig,
  platform: string = currentPlatform(),
): string {
  const { ctrl, alt, shift, meta } = shortcut.modifiers;
  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (meta) parts.push(metaName(platform));
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  parts.push(keyName(shortcut.key));
  return parts.join("+");
}

const EMPTY: ReadonlyMap<string, string> = new Map();
const indexes = new WeakMap<object, Map<string, string>>();

/**
 * Action id -> shortcut label, built once per config object (the config
 * signal hands out a new object when the user edits shortcuts). Empty when
 * keyboard shortcuts are turned off: listing keys that do nothing misleads.
 */
export function shortcutIndex(
  config: Pick<KeyboardShortcutConfig, "shortcuts">,
  enabled: boolean,
): ReadonlyMap<string, string> {
  if (!enabled) return EMPTY;
  let index = indexes.get(config);
  if (!index) {
    index = new Map();
    const platform = currentPlatform();
    for (const shortcut of Object.values(config.shortcuts)) {
      if (!shortcut.action || index.has(shortcut.action)) continue;
      index.set(shortcut.action, formatShortcut(shortcut, platform));
    }
    indexes.set(config, index);
  }
  return index;
}
