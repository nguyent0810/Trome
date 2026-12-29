// SPDX-License-Identifier: MPL-2.0

/**
 * Trome is a personal build: it does not take part in Floorp's remote
 * experiments unless the user opts in with `floorp.experiments.enabled`.
 * Cached assignments keep working without the request.
 */
export const EXPERIMENTS_ENABLED_PREF = "floorp.experiments.enabled";
export const EXPERIMENTS_ENABLED_DEFAULT = false;

export type ExperimentsPolicyInput = {
  enabled: boolean;
  /** `floorp.experiments.manifestUrl`, used for local testing. */
  manifestOverride: string | null;
  nonLocalConnectionsDisabled: boolean;
};

export function mayFetchExperimentsManifest(
  input: ExperimentsPolicyInput,
): boolean {
  return experimentsStartupAction(input) === "fetch";
}

/**
 * - fetch: download the manifest and (re)assign variants.
 * - keep-cache: opted in but offline (tests); use cached assignments.
 * - clear-cache: opted out; drop assignments a shared Floorp profile cached,
 *   so an upgraded profile does not keep running old experiments.
 */
export function experimentsStartupAction(
  input: ExperimentsPolicyInput,
): "fetch" | "keep-cache" | "clear-cache" {
  if (input.manifestOverride) return "fetch";
  if (!input.enabled) return "clear-cache";
  return input.nonLocalConnectionsDisabled ? "keep-cache" : "fetch";
}
