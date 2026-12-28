import { rpc } from "../../lib/rpc/rpc.ts";
import { PRIVACY_PREFS, privacyLevelFromPrefs } from "./privacy-level.ts";
import type { CurrentPrivacyLevel, PrivacyPrefWrites } from "./types.ts";

export async function getPrivacyLevel(): Promise<CurrentPrivacyLevel> {
  return privacyLevelFromPrefs(
    await rpc.getStringPref(PRIVACY_PREFS.category),
  );
}

export async function applyPrivacyWrites(
  writes: PrivacyPrefWrites,
): Promise<void> {
  await rpc.setStringPref(PRIVACY_PREFS.category, writes.category);
  if (writes.globalPrivacyControl) {
    await rpc.setBoolPref(PRIVACY_PREFS.globalPrivacyControl, true);
  }
}
