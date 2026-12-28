/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The rail's "+" opens this catalog: a grid of popular web apps, one click
 * each. Apps already on the rail show as added and open instead. The footer
 * leads to the full "Add panel" form for any other site or tool.
 */

import { createMemo, createSignal, For, onCleanup } from "solid-js";
import { render } from "@nora/solid-xul";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import { panelSidebarConfig, panelSidebarData } from "../data/data.ts";
import {
  addedCatalogKeys,
  catalogGridMove,
  catalogPanelId,
  SERVICE_CATALOG,
  serviceMonogram,
} from "../utils/service-catalog.ts";
import { addCatalogServicePanel } from "../utils/social-containers.ts";
import type { CatalogService, Panel } from "../utils/type.ts";
import { showPanelSidebarAddModal } from "./panel-sidebar-modal.tsx";
import type { CPanelSidebar } from "./panel-sidebar.tsx";

export const SERVICE_CATALOG_POPUP_ID = "panel-sidebar-catalog";
/** Must match grid-template-columns in style.css. */
const CATALOG_COLUMNS = 4;

function catalogTiles(): HTMLElement[] {
  return [
    ...(catalogPopup()?.querySelectorAll<HTMLElement>(".trome-catalog-tile") ??
      []),
  ];
}

/** Arrow keys, Home and End move between tiles. */
function handleGridKeyDown(event: KeyboardEvent): void {
  const tiles = catalogTiles();
  const index = tiles.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  const next = catalogGridMove(index, event.key, tiles.length, CATALOG_COLUMNS);
  if (next === null) return;
  event.preventDefault();
  tiles[next]?.focus();
}

const getTexts = () => ({
  title: i18next.t("panelSidebar.catalog.title"),
  subtitle: i18next.t("panelSidebar.catalog.subtitle"),
  added: i18next.t("panelSidebar.catalog.added"),
  other: i18next.t("panelSidebar.catalog.other"),
});

function catalogPopup(): XULPopupElement | null {
  return document?.getElementById(
    SERVICE_CATALOG_POPUP_ID,
  ) as unknown as XULPopupElement | null;
}

/** Open the catalog beside the rail's "+" button. */
export function showServiceCatalog(anchor: Element | null): void {
  const popup = catalogPopup();
  if (!popup) {
    showPanelSidebarAddModal();
    return;
  }
  // The rail sits on the right when position_start is set: open leftwards.
  const position = panelSidebarConfig().position_start
    ? "start_before"
    : "end_before";
  popup.openPopup(anchor, position, 0, 0, false, false);
}

function CatalogTile(props: {
  service: CatalogService;
  added: boolean;
  addedLabel: string;
  onPick: (service: CatalogService) => void;
}) {
  const tooltip = () =>
    props.added
      ? i18next.t("panelSidebar.catalog.addedTooltip", {
        name: props.service.name,
      })
      : i18next.t("panelSidebar.catalog.addTooltip", {
        name: props.service.name,
      });
  return (
    <button
      type="button"
      class="trome-catalog-tile"
      data-service={props.service.key}
      data-added={props.added}
      title={tooltip()}
      aria-label={tooltip()}
      onClick={() => props.onPick(props.service)}
    >
      <span
        class="trome-catalog-monogram"
        style={{ "background-color": props.service.color }}
        aria-hidden="true"
      >
        {serviceMonogram(props.service.name)}
      </span>
      <span class="trome-catalog-name">{props.service.name}</span>
      <span class="trome-catalog-state">
        {props.added ? props.addedLabel : ""}
      </span>
    </button>
  );
}

function ServiceCatalogPopup(props: { ctx: CPanelSidebar }) {
  const [texts, setTexts] = createSignal(getTexts());
  addI18nObserver(() => setTexts(getTexts()));
  const added = createMemo(() => addedCatalogKeys(panelSidebarData()));

  const close = () => catalogPopup()?.hidePopup();

  const pick = (service: CatalogService) => {
    close();
    const existing = findServicePanel(service, panelSidebarData());
    const panel = existing ?? addCatalogServicePanel(service);
    if (panel) {
      props.ctx.openPanel(panel.id);
    }
  };

  return (
    <xul:panel
      id={SERVICE_CATALOG_POPUP_ID}
      type="arrow"
      class="trome-catalog-popup"
      role="dialog"
      aria-labelledby="trome-catalog-title"
    >
      <div class="trome-catalog">
        <div class="trome-catalog-header">
          <h2 id="trome-catalog-title" class="trome-catalog-title">
            {texts().title}
          </h2>
          <p class="trome-catalog-subtitle">{texts().subtitle}</p>
        </div>
        <div class="trome-catalog-grid" onKeyDown={handleGridKeyDown}>
          <For each={SERVICE_CATALOG}>
            {(service) => (
              <CatalogTile
                service={service}
                added={added().has(service.key)}
                addedLabel={texts().added}
                onPick={pick}
              />
            )}
          </For>
        </div>
        <button
          type="button"
          class="trome-catalog-other"
          onClick={() => {
            close();
            showPanelSidebarAddModal();
          }}
        >
          {texts().other}
        </button>
      </div>
    </xul:panel>
  );
}

/** The rail panel already opening this service: its own id, else by host. */
function findServicePanel(
  service: CatalogService,
  panels: readonly Panel[],
): Panel | undefined {
  const byId = panels.find((panel) => panel.id === catalogPanelId(service));
  if (byId) return byId;
  return panels.find((panel) =>
    panel.type === "web" && addedCatalogKeys([panel]).has(service.key)
  );
}

export function renderServiceCatalog(ctx: CPanelSidebar): void {
  const popupSet = document?.getElementById("mainPopupSet");
  if (!popupSet) {
    return;
  }
  render(() => <ServiceCatalogPopup ctx={ctx} />, popupSet, {
    hotCtx: import.meta.hot,
  });
  // Keyboard users land on the first tile.
  const focusFirstTile = () => catalogTiles()[0]?.focus();
  catalogPopup()?.addEventListener("popupshown", focusFirstTile);
  onCleanup(() =>
    catalogPopup()?.removeEventListener("popupshown", focusFirstTile)
  );
}
