// SPDX-License-Identifier: MPL-2.0

/** Either preference makes the browser-side OS APIs and local server useful. */
export const OS_MODULE_PREFS = [
  "floorp.os.enabled",
  "floorp.mcp.enabled",
] as const;

export type BoolPrefPort = {
  readBool(name: string): boolean;
  addObserver(name: string, callback: () => void): void;
  removeObserver(name: string, callback: () => void): void;
};

/**
 * Run `load` once: now if any pref is on, otherwise the first time one of
 * them turns on. Observers are removed after loading.
 */
export function loadWhenAnyPrefOn(
  prefs: readonly string[],
  port: BoolPrefPort,
  load: () => void,
): void {
  if (prefs.some((name) => port.readBool(name))) {
    load();
    return;
  }
  const onChange = () => {
    if (!prefs.some((name) => port.readBool(name))) return;
    for (const name of prefs) port.removeObserver(name, onChange);
    load();
  };
  for (const name of prefs) port.addObserver(name, onChange);
}
