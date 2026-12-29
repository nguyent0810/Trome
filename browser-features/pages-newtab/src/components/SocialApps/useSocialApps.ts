// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";
import { fetchSocialApps } from "./bridge.ts";
import { applySocialReply, EMPTY_VIEW, needsIcons } from "./socialApps.ts";
import type { SocialAppsView } from "./types.ts";

const REFRESH_MS = 5000;

/**
 * Live social rail state. Refreshes when the page becomes visible and every
 * 5 s while it stays visible; a hidden New Tab does not poll at all, nor
 * does a Home that shows nothing from the rail (`enabled` false).
 */
export function useSocialApps(enabled = true): SocialAppsView {
  const [view, setView] = useState<SocialAppsView>(EMPTY_VIEW);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let disposed = false;
    let current = EMPTY_VIEW;
    let icons: ReadonlyMap<string, string> = new Map();

    const refresh = async (): Promise<void> => {
      if (inFlight || disposed) return;
      inFlight = true;
      try {
        let withIcons = icons.size === 0;
        let reply = await fetchSocialApps(withIcons);
        if (reply && !withIcons && needsIcons(reply.apps, icons)) {
          // A new app appeared: ask again, with icons this time.
          const withIconsReply = await fetchSocialApps(true);
          if (withIconsReply) {
            reply = withIconsReply;
            withIcons = true;
          }
        }
        if (disposed) return;
        const next = applySocialReply(current, reply, withIcons, icons);
        icons = next.icons;
        if (next.view !== current) {
          current = next.view;
          setView(current);
        }
      } finally {
        inFlight = false;
      }
    };

    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || disposed) return;
      timer = setTimeout(async () => {
        await refresh();
        schedule();
      }, REFRESH_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh().then(schedule);
      } else {
        clearTimeout(timer);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") refresh().then(schedule);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  return view;
}
