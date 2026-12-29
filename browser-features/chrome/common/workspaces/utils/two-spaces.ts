// SPDX-License-Identifier: MPL-2.0

/**
 * Trome "Không gian": most people need one space, some need two (Personal
 * and Work, proposal 2.11). The switcher stays out of sight until a second
 * space exists; existing users with more spaces keep everything.
 */

export interface ContainerIdentityLike {
  userContextId: number;
  name?: string;
  l10nId?: string;
}

/** The toolbar switcher only matters once there is somewhere to switch to. */
export function isSwitcherVisible(enabled: boolean, workspaceCount: number): boolean {
  return enabled && workspaceCount > 1;
}

/** "New space: Work" is offered while the user has exactly one space. */
export function shouldOfferWorkSpace(workspaceCount: number): boolean {
  return workspaceCount === 1;
}

const WORK_L10N_ID = "user-context-work";
const WORK_NAMES = new Set(["work", "công việc", "cong viec"]);

/** The existing Work container (Firefox default or renamed), never private. */
export function pickWorkContainer(
  identities: readonly ContainerIdentityLike[],
  privateUserContextId: number | null = null,
): number | null {
  const usable = identities.filter((identity) =>
    identity.userContextId > 0 &&
    identity.userContextId !== privateUserContextId
  );
  const byL10n = usable.find((identity) => identity.l10nId === WORK_L10N_ID);
  if (byL10n) return byL10n.userContextId;
  const byName = usable.find((identity) =>
    WORK_NAMES.has((identity.name ?? "").trim().toLocaleLowerCase("vi"))
  );
  return byName?.userContextId ?? null;
}
