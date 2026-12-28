// SPDX-License-Identifier: MPL-2.0

/**
 * Run a design test with horizontal tabs and restore the user's pref after.
 *
 * Some design invariants are defined for horizontal tabs: with vertical tabs
 * Firefox switches tab tokens (e.g. --tab-padding-inline becomes
 * --tab-padding-inline-vertical) and Floorp paints the panel rail with the
 * tab strip's toolbox colour. Trome turns vertical tabs on by default, so
 * tests of those invariants pin horizontal tabs explicitly.
 */
export async function withHorizontalTabs<T>(run: () => Promise<T>): Promise<T> {
  const pref = "sidebar.verticalTabs";
  const hadUserValue = Services.prefs.prefHasUserValue(pref);
  const previous = Services.prefs.getBoolPref(pref, false);
  Services.prefs.setBoolPref(pref, false);
  // Let the tab strip move and colour transitions settle.
  await new Promise((resolve) => setTimeout(resolve, 500));
  try {
    return await run();
  } finally {
    if (hadUserValue) {
      Services.prefs.setBoolPref(pref, previous);
    } else {
      Services.prefs.clearUserPref(pref);
    }
  }
}
