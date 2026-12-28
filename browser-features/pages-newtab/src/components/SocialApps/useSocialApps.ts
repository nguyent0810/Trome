// SPDX-License-Identifier: MPL-2.0

import { useEffect, useRef, useState } from "react";
import { fetchSocialApps } from "./bridge.ts";
import { needsIcons, toSocialTiles, totalUnread } from "./socialApps.ts";
import type { SocialAppTile } from "./types.ts";

const REFRESH_MS = 5000;

export type SocialAppsState = {
  /** False until the first reply, and when the rail API is missing. */
  available: boolean;
  tiles: SocialAppTile[];
  total: number;
};

/**
 * Live social rail state. Refreshes when the page becomes visible and every
 * 5 s while it stays visible; a hidden New Tab does not poll at all.
 */
export function useSocialApps(): SocialAppsState {
  const [state, setState] = useState<SocialAppsState>({
    available: false,
    tiles: [],
    total: 0,
  });
  const icons = useRef(new Map<string, string>());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let disposed = false;

    const refresh = async (withIcons: boolean): Promise<void> => {
      if (inFlight || disposed) return;
      inFlight = true;
      try {
        let reply = await fetchSocialApps(withIcons);
        if (!withIcons && needsIcons(reply.apps, icons.current)) {
          // A new app appeared: fetch once more with its icon.
          reply = await fetchSocialApps(true);
          withIcons = true;
        }
        if (disposed) return;
        if (withIcons) {
          for (const app of reply.apps) {
            icons.current.set(app.url, app.icon ?? "");
          }
        }
        setState({
          available: reply.available,
          tiles: toSocialTiles(reply.apps, icons.current),
          total: totalUnread(reply.apps),
        });
      } finally {
        inFlight = false;
      }
    };

    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || disposed) return;
      timer = setTimeout(async () => {
        await refresh(false);
        schedule();
      }, REFRESH_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh(icons.current.size === 0).then(schedule);
      } else {
        clearTimeout(timer);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") {
      refresh(true).then(schedule);
    }
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return state;
}
