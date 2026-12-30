// SPDX-License-Identifier: MPL-2.0

import i18next from "i18next";
import { PrivateContainer } from "../../private-container/PrivateContainer.ts";
import { setWorkspacesDataStore } from "../data/data.ts";
import type { WorkspacesService } from "../workspacesService.ts";
import type { TWorkspace, TWorkspaceID, TWorkspacesStoreData } from "./type.ts";
import { type ContainerIdentityLike, pickWorkContainer } from "./two-spaces.ts";
import { WORKSPACE_ICON_CANONICAL_PREFIX } from "./workspace-icons.ts";

const { ContextualIdentityService } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs",
);

export const WORK_SPACE_LABEL_KEY = "workspaces.trome.workSpace";

function workName(): string {
  return i18next.t(WORK_SPACE_LABEL_KEY, { defaultValue: "Work" }) as string;
}

function privateContainerId(): number | null {
  try {
    return PrivateContainer.getPrivateContainerUserContextId();
  } catch {
    return null;
  }
}

/**
 * The account container for the Work space: the existing Work container if
 * there is one, otherwise a new one named like the space. Containers are how
 * apps keep a second account signed in separately.
 */
export function ensureWorkContainer(): number {
  const identities = (ContextualIdentityService.getPublicIdentities() as
    ContainerIdentityLike[]).map((identity) => ({
      ...identity,
      name: identity.name ??
        (ContextualIdentityService.getUserContextLabel(
          identity.userContextId,
        ) as string | undefined),
    }));
  const existing = pickWorkContainer(identities, privateContainerId());
  if (existing !== null) return existing;
  const created = ContextualIdentityService.create(
    workName(),
    "briefcase",
    "orange",
  ) as { userContextId: number };
  return created.userContextId;
}

/**
 * Create the second space ("Công việc"), bound to the Work container, without
 * switching to it. Existing spaces are not touched.
 */
export function createWorkSpace(ctx: WorkspacesService): TWorkspaceID {
  const userContextId = ensureWorkContainer();
  const id = ctx.dataManagerCtx.createWorkspace(workName());
  setWorkspacesDataStore("data", (prev) => {
    const map = new Map(prev as unknown as Map<TWorkspaceID, TWorkspace>);
    const workspace = map.get(id);
    if (!workspace) return prev;
    map.set(id, {
      ...workspace,
      userContextId,
      icon: `${WORKSPACE_ICON_CANONICAL_PREFIX}briefcase`,
    });
    return map as unknown as TWorkspacesStoreData["data"];
  });
  setWorkspacesDataStore("order", (prev) => [...prev, id]);
  return id;
}
