/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Live web panels count as open tabs for Firefox's push quota (see
 * panel-push-quota.ts). Parent process only: the push service runs there.
 */

import { WEB_PANEL_BROWSER_IDS_SHARED_KEY } from "../../common/NRWebPanelClipboardTypes.ts";
import {
  installIsTabOpenPatch,
  type IsTabOpenPatchResult,
  type PushRecordPrototypeLike,
} from "./panel-push-quota.ts";

type TopContext = {
  currentURI?: { prePath?: string } | null;
  originAttributes?: { privateBrowsingId?: number };
} | null;

type BrowsingContextStatics = {
  getCurrentTopByBrowserId(browserId: number): TopContext;
};

/** The prePath each live, non-private web panel page shows. */
function* livePanelPrePaths(): Generator<string> {
  const sharedData = Services.ppmm.sharedData as unknown as {
    get(key: string): unknown;
  };
  const ids = sharedData.get(WEB_PANEL_BROWSER_IDS_SHARED_KEY);
  if (!Array.isArray(ids)) return;
  const contexts = (globalThis as unknown as {
    BrowsingContext: BrowsingContextStatics;
  }).BrowsingContext;
  for (const id of ids) {
    if (typeof id !== "number") continue;
    const top = contexts.getCurrentTopByBrowserId(id);
    // Like the original: private windows never count.
    if (!top || (top.originAttributes?.privateBrowsingId ?? 0) !== 0) continue;
    const prePath = top.currentURI?.prePath;
    if (prePath) yield prePath;
  }
}

/**
 * Where the push service loads PushRecord from. It must be the same URL,
 * or the patch lands on another copy of the module. Firefox 162 serves it
 * from moz-src; older builds had it under resource://gre/modules.
 */
const PUSH_RECORD_URLS = [
  "moz-src:///dom/push/PushRecord.sys.mjs",
  "resource://gre/modules/PushRecord.sys.mjs",
];

function pushRecordPrototype(): PushRecordPrototypeLike | null {
  for (const url of PUSH_RECORD_URLS) {
    try {
      const { PushRecord } = ChromeUtils.importESModule(url) as unknown as {
        PushRecord?: { prototype?: PushRecordPrototypeLike };
      };
      if (PushRecord?.prototype) return PushRecord.prototype;
    } catch {
      // Not at this address in this build.
    }
  }
  return null;
}

let result: IsTabOpenPatchResult | null = null;

export const PanelPushQuota = {
  /** Install once per session; later calls return the first result. */
  install(): IsTabOpenPatchResult {
    if (result) return result;
    try {
      const proto = pushRecordPrototype();
      result = proto
        ? installIsTabOpenPatch(proto, livePanelPrePaths)
        : "skipped";
    } catch (error) {
      console.error("[PanelPushQuota]", error);
      result = "skipped";
    }
    if (result === "skipped") {
      console.warn("[PanelPushQuota] PushRecord changed; not patched");
    }
    return result;
  },
  /** For tests and diagnostics. */
  livePanelPrePaths(): string[] {
    return [...livePanelPrePaths()];
  },
};
