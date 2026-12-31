// SPDX-License-Identifier: MPL-2.0

/**
 * Firefox's push service treats a site as "open" only when a tab of an
 * ordinary browser window shows it (PushRecord.isTabOpen). Trome's web
 * panels live in nested windows it never looks at, so for a chat app open
 * in a panel:
 *  - every push its page handles without a notification costs quota, and
 *    after 16 of them the subscription is dropped (UNSUBSCRIBE_QUOTA_EXCEEDED);
 *  - its quota is only refreshed from browsing history.
 * Counting live panels as open tabs gives them the treatment a tab gets: an
 * open site's quota is reset on every push (PushRecord.getLastVisit). The
 * quota itself (dom.push.maxQuotaPerSubscription) is not raised.
 *
 * The prebuilt runtime cannot be patched, so the parent-process module
 * PanelPushQuota.sys.mts wraps the method on PushRecord's prototype. The
 * wrap asks the original first, and stays out when the method no longer
 * looks like the one it was written against.
 */

const PATCHED = Symbol.for("trome.pushRecord.isTabOpen.panels");

type PushRecordLike = { uri?: { prePath?: string } | null };
export type PushRecordPrototypeLike = {
  isTabOpen?: unknown;
  getLastVisit?: unknown;
};
type PatchedFunction = ((this: PushRecordLike) => boolean) & {
  [PATCHED]?: true;
};

export type IsTabOpenPatchResult = "installed" | "already" | "skipped";

/** What the patch reads of a live panel page's top browsing context. */
export type TopContext = {
  currentURI?: { prePath?: string } | null;
  usePrivateBrowsing?: boolean;
  originAttributes?: { privateBrowsingId?: number } | null;
} | null;

/**
 * Whether a panel page may count as an open tab: not private, and known
 * not to be. Like the original, which skips private windows; a page whose
 * private state cannot be read does not count.
 */
export function mayCountAsOpen(top: TopContext): boolean {
  if (!top || top.usePrivateBrowsing === true) return false;
  const id = top.originAttributes?.privateBrowsingId;
  if (typeof id === "number") return id === 0;
  return top.usePrivateBrowsing === false;
}

/** Whether one of the live panels shows exactly this prePath. */
export function panelShowsPrePath(
  livePrePaths: Iterable<string>,
  prePath: string | null | undefined,
): boolean {
  if (!prePath) return false;
  for (const each of livePrePaths) {
    if (each === prePath) return true;
  }
  return false;
}

/**
 * Whether `fn` may call `name`. Gecko drops the source of its own modules,
 * so a function without readable source passes; one whose source is
 * readable must mention `name`.
 */
function mayCall(fn: unknown, name: string): boolean {
  if (typeof fn !== "function") return false;
  let source: string;
  try {
    source = String(fn);
  } catch {
    return true;
  }
  return source.includes(name) || /\[(?:native|sourceless) code\]/
    .test(source);
}

/**
 * Make `proto.isTabOpen` also true for an origin a live web panel shows.
 * `livePrePaths` lists the prePath of each live panel page; it is read on
 * each call, after the original said no. Idempotent.
 */
export function installIsTabOpenPatch(
  proto: PushRecordPrototypeLike,
  livePrePaths: () => Iterable<string>,
): IsTabOpenPatchResult {
  const original = proto.isTabOpen as PatchedFunction | undefined;
  if (typeof original !== "function") return "skipped";
  if (original[PATCHED]) return "already";
  // Written against isTabOpen() taking no argument, read by getLastVisit().
  if (original.length !== 0 || !mayCall(proto.getLastVisit, "isTabOpen")) {
    return "skipped";
  }
  const patched: PatchedFunction = function (this: PushRecordLike): boolean {
    if (original.call(this)) return true;
    try {
      return panelShowsPrePath(livePrePaths(), this?.uri?.prePath);
    } catch {
      return false;
    }
  };
  Object.defineProperty(patched, PATCHED, { value: true });
  proto.isTabOpen = patched;
  return "installed";
}
