import { rpc } from "../../lib/rpc/rpc.ts";
import {
  PRIVACY_PREFS,
  privacyLevelFromPrefs,
  privacyPrefWrites,
} from "./privacy-level.ts";
import type { CurrentPrivacyLevel, PrivacyLevel } from "./types.ts";

export async function getPrivacyLevel(): Promise<CurrentPrivacyLevel> {
  return privacyLevelFromPrefs(
    await rpc.getStringPref(PRIVACY_PREFS.category),
  );
}

export async function setPrivacyLevel(level: PrivacyLevel): Promise<void> {
  const writes = privacyPrefWrites(level);
  await rpc.setStringPref(PRIVACY_PREFS.category, writes.category);
  await rpc.setBoolPref(
    PRIVACY_PREFS.globalPrivacyControl,
    writes.globalPrivacyControl,
  );
}
