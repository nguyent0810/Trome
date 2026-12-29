// SPDX-License-Identifier: MPL-2.0

/**
 * Trome is a personal build: it does not take part in Floorp's remote
 * experiments unless the user opts in with `floorp.experiments.enabled`.
 * Cached assignments keep working without the request.
 */
export const EXPERIMENTS_ENABLED_PREF = "floorp.experiments.enabled";
export const EXPERIMENTS_ENABLED_DEFAULT = false;

export function mayFetchExperimentsManifest(input: {
  enabled: boolean;
  /** `floorp.experiments.manifestUrl`, used for local testing. */
  manifestOverride: string | null;
  nonLocalConnectionsDisabled: boolean;
}): boolean {
  if (input.manifestOverride) return true;
  return input.enabled && !input.nonLocalConnectionsDisabled;
}
