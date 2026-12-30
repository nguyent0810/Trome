// SPDX-License-Identifier: MPL-2.0

/**
 * Startup decisions of NoranekoStartup that skip importing modules Trome
 * leaves off. Pure, so they are tested without a browser restart.
 */

/** Set once the web-app default below has been applied to a profile. */
export const WEB_APPS_DEFAULT_MIGRATION_PREF =
  "trome.migration.webAppsOffByDefault";

/** Size of `ssb/ssb.json` with no app in it (`{}`). */
const EMPTY_WEB_APP_STORE_BYTES = 2;

/**
 * Floorp's PWA module stored `floorp.browser.ssb.enabled=true` as a user
 * value the first time it ran, whether or not the user wanted web apps. Drop
 * that value (falling back to Trome's default, off) only when no web app is
 * installed, so someone who uses web apps keeps them.
 */
export function shouldTurnOffAutoEnabledWebApps(input: {
  hasUserValue: boolean;
  value: boolean;
  /** Size of `<profile>/ssb/ssb.json`, 0 when it does not exist. */
  storeBytes: number;
}): boolean {
  return input.hasUserValue && input.value &&
    input.storeBytes <= EMPTY_WEB_APP_STORE_BYTES;
}

/**
 * Experiments.init() only does work when the user takes part, a test points
 * it at a manifest, or an older profile still has assignments to clear.
 */
export function experimentsNeedStartup(input: {
  enabled: boolean;
  manifestOverride: boolean;
  hasCachedAssignments: boolean;
}): boolean {
  return input.enabled || input.manifestOverride || input.hasCachedAssignments;
}
