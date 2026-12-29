import type { ReactNode } from "react";

export interface HomeHeaderProps {
  /** Rendered in the slot right under the date (e.g. the lunar date). */
  children?: ReactNode;
}

/** One tab of the browser window, as the "Continue" card reads it. */
export type TabSnapshot = {
  /** Stable for the page's lifetime; used to switch back to the tab. */
  key: string;
  title: string;
  url: string;
  /** Local icon (data:/chrome:), "" for a letter. */
  icon: string;
  /** ms since epoch; may be Infinity for the selected tab. */
  lastAccessed: number;
  groupId: string | null;
  pinned: boolean;
  selected: boolean;
};

export type TabGroupSnapshot = {
  id: string;
  label: string;
  /** Firefox tab group colour name ("blue", "green"...). */
  color: string;
};

export type BrowserSnapshot = {
  tabs: TabSnapshot[];
  groups: TabGroupSnapshot[];
};

/** One row of the "Continue" card. */
export type ContinueItem =
  | {
    kind: "group";
    id: string;
    label: string;
    color: string;
    tabCount: number;
    lastAccessed: number;
    /** The group's most recent tab, selected when the row is clicked. */
    focusKey: string;
  }
  | {
    kind: "tab";
    key: string;
    title: string;
    url: string;
    icon: string;
    lastAccessed: number;
  };

export type RelativeTime = {
  unit: "now" | "minutes" | "hours" | "yesterday" | "days";
  count: number;
};
