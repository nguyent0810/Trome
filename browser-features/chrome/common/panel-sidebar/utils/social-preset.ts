/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Social preset: the messaging and mail web apps a fresh profile starts with,
 * each signed in inside its own container.
 *
 * Panels sharing a login (Facebook and Messenger) share one container, so one
 * sign-in serves both. Containers are created once per profile, on the first
 * window that finds a preset panel without a container.
 */

import type {
  Panel,
  Panels,
  SocialContainerGroup,
  SocialService,
} from "./type.ts";

export const SOCIAL_PANEL_ID_PREFIX = "social-";

/**
 * JSON array of the userContextIds that "Add another account" created. Such a
 * container is removed, with its cookies, once no panel uses it any more.
 */
export const ACCOUNT_CONTAINERS_PREF = "floorp.panelSidebar.accountContainers";

export const SOCIAL_CONTAINER_GROUPS: readonly SocialContainerGroup[] = [
  { key: "facebook", name: "Facebook", icon: "fingerprint", color: "blue" },
  { key: "zalo", name: "Zalo", icon: "circle", color: "turquoise" },
  { key: "whatsapp", name: "WhatsApp", icon: "circle", color: "green" },
  { key: "google", name: "Google", icon: "briefcase", color: "red" },
  { key: "slack", name: "Slack", icon: "briefcase", color: "purple" },
  { key: "telegram", name: "Telegram", icon: "circle", color: "yellow" },
];

/**
 * Sidebar order: chat first, then feeds and mail. WhatsApp clips its page
 * below about 520px and Zalo below about 600px, so they get their own width. Chat apps and
 * Gmail keep running in the background so their messages and badges arrive.
 */
export const SOCIAL_SERVICES: readonly SocialService[] = [
  {
    key: "messenger",
    // messenger.com closed in April 2026; Messenger lives on facebook.com.
    url: "https://www.facebook.com/messages/",
    group: "facebook",
    mobileUserAgent: false,
    width: 0,
    keepAlive: true,
  },
  {
    key: "zalo",
    url: "https://chat.zalo.me/",
    group: "zalo",
    mobileUserAgent: false,
    width: 600,
    keepAlive: true,
  },
  {
    key: "whatsapp",
    url: "https://web.whatsapp.com/",
    group: "whatsapp",
    mobileUserAgent: false,
    width: 520,
    keepAlive: true,
  },
  {
    key: "facebook",
    url: "https://www.facebook.com/",
    group: "facebook",
    mobileUserAgent: true,
    width: 0,
    keepAlive: false,
  },
  {
    key: "gmail",
    url: "https://mail.google.com/mail/",
    group: "google",
    mobileUserAgent: false,
    width: 0,
    // Gmail's service worker has no push handler: asleep, mail is missed.
    keepAlive: true,
  },
  {
    key: "slack",
    url: "https://app.slack.com/client",
    group: "slack",
    mobileUserAgent: false,
    width: 0,
    keepAlive: true,
  },
  {
    key: "telegram",
    url: "https://web.telegram.org/a/",
    group: "telegram",
    mobileUserAgent: false,
    width: 0,
    keepAlive: true,
  },
];

export function socialPanelId(service: SocialService): string {
  return `${SOCIAL_PANEL_ID_PREFIX}${service.key}`;
}

/** The preset web panels, without containers yet. */
export function socialPresetPanels(): Panels {
  return SOCIAL_SERVICES.map((service): Panel => ({
    id: socialPanelId(service),
    type: "web",
    url: service.url,
    width: service.width,
    keepAlive: service.keepAlive,
    icon: undefined,
    userContextId: undefined,
    zoomLevel: undefined,
    userAgent: service.mobileUserAgent,
    extensionId: undefined,
  }));
}

function serviceForPanelId(panelId: string): SocialService | undefined {
  return SOCIAL_SERVICES.find((service) => socialPanelId(service) === panelId);
}

function groupForKey(key: string): SocialContainerGroup | undefined {
  return SOCIAL_CONTAINER_GROUPS.find((group) => group.key === key);
}

/**
 * Give each preset panel that has no container the container of its group.
 * `resolveContainer` is asked once per group and returns its userContextId,
 * or null when no container could be made (the panel then stays without one).
 * Panels the user added, and preset panels the user already moved to a
 * container, are left as they are.
 */
export function assignSocialContainers(
  panels: Panels,
  resolveContainer: (group: SocialContainerGroup) => number | null,
): { panels: Panels; changed: boolean } {
  const resolved = new Map<string, number | null>();
  let changed = false;

  const result = panels.map((panel) => {
    if (panel.type !== "web" || (panel.userContextId ?? 0) !== 0) {
      return panel;
    }
    const service = serviceForPanelId(panel.id);
    const group = service ? groupForKey(service.group) : undefined;
    if (!group) {
      return panel;
    }
    if (!resolved.has(group.key)) {
      resolved.set(group.key, resolveContainer(group));
    }
    const userContextId = resolved.get(group.key);
    if (userContextId === null || userContextId === undefined) {
      return panel;
    }
    changed = true;
    return { ...panel, userContextId };
  });

  return { panels: result, changed };
}

/**
 * Name for the container of an extra account: the base name when it is free,
 * else "Facebook 2", or the next number not already used.
 */
export function nextAccountContainerName(
  baseName: string,
  existingNames: readonly string[],
): string {
  const taken = new Set(existingNames);
  if (!taken.has(baseName)) {
    return baseName;
  }
  for (let n = 2;; n++) {
    const candidate = `${baseName} ${n}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

/**
 * Account containers no panel uses any more. `tracked` is what
 * ACCOUNT_CONTAINERS_PREF holds; anything else is left alone.
 */
export function unusedAccountContainers(
  tracked: readonly number[],
  panels: Panels,
): number[] {
  const used = new Set(panels.map((panel) => panel.userContextId ?? 0));
  return tracked.filter((id) => !used.has(id));
}

/** Read ACCOUNT_CONTAINERS_PREF's JSON, dropping anything malformed. */
export function parseTrackedContainers(raw: string): number[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((id): id is number => Number.isInteger(id) && id > 0)
      : [];
  } catch {
    return [];
  }
}

/** Container name to number from: the panel's container, else its host. */
export function accountBaseName(
  containerName: string | null,
  url: string | null | undefined,
): string {
  if (containerName) {
    // "Facebook 2" numbers on from "Facebook"; "Work 2024" stays as it is.
    return containerName.replace(/ \d{1,2}$/, "");
  }
  try {
    return new URL(url ?? "").hostname.replace(/^www\./, "") || "Account";
  } catch {
    return "Account";
  }
}
