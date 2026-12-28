/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { createEffect } from "solid-js";
import { panelSidebarData, setPanelSidebarData } from "../data/data.ts";
import {
  ACCOUNT_CONTAINERS_PREF,
  accountBaseName,
  assignSocialContainers,
  nextAccountContainerName,
  parseTrackedContainers,
  unusedAccountContainers,
} from "./social-preset.ts";
import { catalogPanel } from "./service-catalog.ts";
import type { CatalogService, Panel, SocialContainerGroup } from "./type.ts";

const { ContextualIdentityService } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs",
);

type Identity = { userContextId: number };

function publicIdentities(): Identity[] {
  return (ContextualIdentityService.getPublicIdentities() ?? []) as Identity[];
}

/** The container's name as the user sees it, "" when it does not exist. */
export function containerLabel(userContextId: number): string {
  try {
    return String(
      ContextualIdentityService.getUserContextLabel(userContextId) ?? "",
    );
  } catch {
    return "";
  }
}

function existingContainerLabels(): string[] {
  return publicIdentities().map((identity) =>
    containerLabel(identity.userContextId)
  );
}

function createContainer(
  name: string,
  icon: string,
  color: string,
): number | null {
  try {
    const identity = ContextualIdentityService.create(name, icon, color) as
      | Identity
      | undefined;
    return Number.isInteger(identity?.userContextId)
      ? identity!.userContextId
      : null;
  } catch (error) {
    console.error("[PanelSidebar] Failed to create container", name, error);
    return null;
  }
}

/** Reuse a container with the group's name, else make one. */
function resolveGroupContainer(group: SocialContainerGroup): number | null {
  const existing = publicIdentities().find((identity) =>
    containerLabel(identity.userContextId) === group.name
  );
  if (existing) {
    return existing.userContextId;
  }
  return createContainer(group.name, group.icon, group.color);
}

/**
 * Put every preset social panel that has no container into its group's
 * container. Runs on each window start: it reuses containers by name, so it
 * retries a failed creation and repairs panel data that fell back to defaults
 * without creating duplicates.
 */
export function ensureSocialPresetContainers(): void {
  const { panels, changed } = assignSocialContainers(
    panelSidebarData(),
    resolveGroupContainer,
  );
  if (changed) {
    setPanelSidebarData(panels);
  }
}

function trackedAccountContainers(): number[] {
  return parseTrackedContainers(
    Services.prefs.getStringPref(ACCOUNT_CONTAINERS_PREF, "[]"),
  );
}

function setTrackedAccountContainers(ids: readonly number[]): void {
  Services.prefs.setStringPref(ACCOUNT_CONTAINERS_PREF, JSON.stringify(ids));
}

/**
 * Remove the containers "Add another account" made that no panel uses now,
 * together with their cookies and site data: deleting the panel signs the
 * account out. Covers deletion from the sidebar and from Settings alike.
 */
function sweepUnusedAccountContainers(): void {
  const tracked = trackedAccountContainers();
  const unused = unusedAccountContainers(tracked, panelSidebarData());
  if (unused.length === 0) {
    return;
  }
  for (const userContextId of unused) {
    try {
      Services.clearData.deleteDataFromOriginAttributesPattern({
        userContextId,
      });
      ContextualIdentityService.remove(userContextId);
    } catch (error) {
      console.error(
        "[PanelSidebar] Failed to remove account container",
        userContextId,
        error,
      );
    }
  }
  setTrackedAccountContainers(tracked.filter((id) => !unused.includes(id)));
}

/** Keep account containers in step with the panels that use them. */
export function watchAccountContainers(): void {
  createEffect(() => {
    panelSidebarData();
    sweepUnusedAccountContainers();
  });
}

/**
 * Add a copy of a web panel in a new container, so a second account of the
 * same service can be signed in beside the first. Returns the new panel.
 */
export function addAccountPanel(panel: Panel): Panel | null {
  if (panel.type !== "web") {
    return null;
  }
  const currentId = panel.userContextId ?? 0;
  const baseName = accountBaseName(
    currentId !== 0 ? containerLabel(currentId) || null : null,
    panel.url,
  );
  const name = nextAccountContainerName(baseName, existingContainerLabels());
  const userContextId = createContainer(name, "fingerprint", "orange");
  if (userContextId === null) {
    return null;
  }
  // Track it first: if the panel never gets saved, the next sweep removes
  // the orphan. Tracking does not trigger a sweep; adding the panel does.
  setTrackedAccountContainers([...trackedAccountContainers(), userContextId]);

  const copy: Panel = { ...panel, id: crypto.randomUUID(), userContextId };
  setPanelSidebarData((prev: Panel[]) => {
    const index = prev.findIndex((p: Panel) => p.id === panel.id);
    if (index < 0) {
      return [...prev, copy];
    }
    return [...prev.slice(0, index + 1), copy, ...prev.slice(index + 1)];
  });
  return copy;
}

/**
 * Add a catalog app after the rail's last web panel, in its login group's
 * container (reused by name, made when missing). Without a container it
 * still gets added, outside any container.
 */
export function addCatalogServicePanel(service: CatalogService): Panel {
  const panel = catalogPanel(service, resolveGroupContainer(service.group));
  setPanelSidebarData((prev: Panel[]) => {
    const lastWeb = prev.findLastIndex((p: Panel) => p.type === "web");
    return [...prev.slice(0, lastWeb + 1), panel, ...prev.slice(lastWeb + 1)];
  });
  return panel;
}
