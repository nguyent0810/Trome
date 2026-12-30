// SPDX-License-Identifier: MPL-2.0

import { Show, For } from "solid-js";
import i18next from "i18next";
import type { PaletteCommand } from "../types.ts";
import { getHighlightSegments, type TextSegment } from "../utils/highlight.ts";
import { getShortcutForAction } from "../command-registry.ts";

interface CommandItemProps {
  command: PaletteCommand;
  isSelected: boolean;
  query: string;
  onSelect: () => void;
  onExecute: () => void;
}

export function CommandItem(props: CommandItemProps) {
  const handleMouseEnter = () => {
    props.onSelect();
  };

  const handleClick = () => {
    props.onExecute();
  };

  const segments = (): TextSegment[] =>
    getHighlightSegments(props.query, props.command.label);

  const shortcut = (): string | null =>
    getShortcutForAction(props.command.shortcutActionId ?? props.command.id);

  /** "99+" past 99, as the sidebar rail shows it; "" for a dot. */
  const badgeText = (): string | null => {
    const badge = props.command.badge;
    if (!badge) return null;
    if (badge.count > 0) return badge.count > 99 ? "99+" : String(badge.count);
    return badge.dot ? "" : null;
  };

  const badgeLabel = (): string => {
    const count = props.command.badge?.count ?? 0;
    return count > 0
      ? i18next.t("commandPalette.social.unreadBadge", {
        defaultValue: "{{count}} unread",
        count,
      })
      : i18next.t("commandPalette.social.unreadDot", {
        defaultValue: "New activity",
      });
  };

  return (
    <div
      class="command-palette-item"
      data-selected={props.isSelected ? "true" : undefined}
      onMouseEnter={handleMouseEnter}
      onClick={handleClick}
      role="option"
      aria-selected={props.isSelected}
      tabindex={props.isSelected ? 0 : -1}
    >
      <Show when={props.command.iconUrl}>
        {(src) => (
          <img
            class="command-palette-item-icon"
            data-symbolic={src().startsWith("chrome://") ? "true" : undefined}
            src={src()}
            alt=""
            width="16"
            height="16"
          />
        )}
      </Show>
      <div class="command-palette-item-info">
        <span class="command-palette-item-label">
          <For each={segments()}>
            {(seg) =>
              seg.matched ? (
                <strong class="command-palette-match">{seg.text}</strong>
              ) : (
                seg.text
              )
            }
          </For>
        </span>
        {props.command.description && (
          <span class="command-palette-item-description">
            {props.command.description}
          </span>
        )}
      </div>
      <Show when={badgeText() !== null}>
        <span
          class="command-palette-unread-badge"
          data-dot={badgeText() === "" ? "true" : undefined}
          title={badgeLabel()}
          aria-label={badgeLabel()}
        >
          {badgeText()}
        </span>
      </Show>
      <Show when={shortcut()}>
        {(s) => <kbd class="command-palette-shortcut-badge">{s()}</kbd>}
      </Show>
    </div>
  );
}
