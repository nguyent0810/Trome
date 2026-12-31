/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { CPanelSidebar } from "./panel-sidebar.tsx";
import { createSignal, Show } from "solid-js";
import type { Panel } from "../utils/type.ts";
import { ContextMenuUtils } from "#features-chrome/utils/context-menu.tsx";
import { createRoot, getOwner, type Owner, runWithOwner } from "solid-js";
import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import {
  appMutedUntil,
  focusAllowedPanels,
  isFocusMode,
  muteApp,
  setPanelAllowedInFocus,
  toggleFocusMode,
  unmuteApp,
} from "../utils/focus-mode-state.ts";
import { formatClock } from "../utils/inbox-format.ts";
import { morningMuteIsToday } from "../utils/app-mute.ts";
import type { MuteDuration } from "../utils/type.ts";
import { canPopOut } from "../utils/popped-out.ts";

const translationKeys = {
  unload: "panelSidebar.contextMenu.unload",
  mute: "panelSidebar.contextMenu.mute",
  changeZoom: "panelSidebar.contextMenu.changeZoom",
  zoomIn: "panelSidebar.contextMenu.zoomIn",
  zoomOut: "panelSidebar.contextMenu.zoomOut",
  resetZoom: "panelSidebar.contextMenu.resetZoom",
  changeUA: "panelSidebar.contextMenu.changeUA",
  addAccount: "panelSidebar.contextMenu.addAccount",
  keepAlive: "panelSidebar.contextMenu.keepAlive",
  focusMode: "panelSidebar.focusMode.toggle",
  muteFor: "panelSidebar.contextMenu.muteFor",
  muteHour: "panelSidebar.inbox.muteHour",
  muteMorning: "panelSidebar.inbox.muteMorning",
  muteForever: "panelSidebar.inbox.muteForever",
  allowInFocus: "panelSidebar.contextMenu.allowInFocus",
  delete: "panelSidebar.contextMenu.delete",
  popOut: "panelSidebar.contextMenu.popOut",
};

const getTranslations = () => ({
  unload: i18next.t(translationKeys.unload),
  mute: i18next.t(translationKeys.mute),
  changeZoom: i18next.t(translationKeys.changeZoom),
  zoomIn: i18next.t(translationKeys.zoomIn),
  zoomOut: i18next.t(translationKeys.zoomOut),
  resetZoom: i18next.t(translationKeys.resetZoom),
  changeUA: i18next.t(translationKeys.changeUA),
  addAccount: i18next.t(translationKeys.addAccount),
  keepAlive: i18next.t(translationKeys.keepAlive),
  focusMode: i18next.t(translationKeys.focusMode),
  muteFor: i18next.t(translationKeys.muteFor),
  muteHour: i18next.t(translationKeys.muteHour),
  muteMorning: i18next.t(translationKeys.muteMorning),
  muteForever: i18next.t(translationKeys.muteForever),
  allowInFocus: i18next.t(translationKeys.allowInFocus),
  delete: i18next.t(translationKeys.delete),
  popOut: i18next.t(translationKeys.popOut),
});

export const [contextPanel, setContextPanel] = createSignal<Panel | null>(null);

const contextPanelMutedUntil = () => {
  const id = contextPanel()?.id;
  return id ? appMutedUntil(id) : undefined;
};

const contextPanelAllowed = () => {
  const id = contextPanel()?.id;
  return !!id && focusAllowedPanels().includes(id);
};

/** "Unmute (muted until 17:30)". */
const unmuteLabel = () => {
  const until = contextPanelMutedUntil();
  return until === null || until === undefined
    ? i18next.t("panelSidebar.contextMenu.unmuteApp")
    : i18next.t("panelSidebar.contextMenu.unmuteAppUntil", {
      time: formatClock(until),
    });
};

export class SidebarContextMenuElem {
  ctx: CPanelSidebar;
  constructor(ctx: CPanelSidebar) {
    this.ctx = ctx;
    const owner: Owner | null = getOwner();
    const exec = () =>
      ContextMenuUtils.addToolbarContentMenuPopupSet(() =>
        this.sidebarContextMenu()
      );
    if (owner) runWithOwner(owner, exec);
    else createRoot(exec);
  }

  public contextPanelId: string | null = null;

  private getPanelByOriginalTarget(target: XULElement | null) {
    if (!target) {
      return;
    }

    let currentElement: Element | null = target as unknown as Element;
    let panelId: string | undefined;

    for (let i = 0; i < 10 && currentElement && !panelId; i++) {
      panelId = currentElement.getAttribute("data-panel-id") || undefined;

      if (!panelId && currentElement.parentElement) {
        currentElement = currentElement.parentElement;
      }
    }

    if (!panelId) {
      return;
    }

    const gPanelSidebar = this.ctx;
    return gPanelSidebar.getPanelData(panelId);
  }

  private handlePopupShowing(e: Event) {
    if (!e.explicitOriginalTarget) {
      return;
    }

    const panel = this.getPanelByOriginalTarget(
      e.explicitOriginalTarget as XULElement,
    );

    if (!panel) {
      return;
    }

    setContextPanel(panel);
  }

  private handlePopupHiding() {
    setTimeout(() => {
      setContextPanel(null);
    }, 0);
  }

  private safeExecuteCommand(callback: () => void) {
    try {
      callback();
    } catch (error) {
      console.error("Command execution error:", error);
    } finally {
      if (typeof document !== "undefined" && document) {
        const contextMenu = document.getElementById("webpanel-context");
        if (contextMenu) {
          // @ts-expect-error - Fix type error
          contextMenu.hidePopup();
        }
      }
    }
  }

  private handleUnloadCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.unloadPanel(panelId);
      });
    }
  }

  private handleDeleteCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.deletePanel(panelId);
      });
    }
  }

  private handleMuteCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.mutePanel(panelId);
      });
    }
  }

  private handleChangeZoomLevelCommand(type: "in" | "out" | "reset") {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.changeZoomLevel(panelId, type);
      });
    }
  }

  private handleChangeUserAgentCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.changeUserAgent(panelId);
      });
    }
  }

  private handleAddAccountCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.addAccount(panelId);
      });
    }
  }

  private handleKeepAliveCommand() {
    const gPanelSidebar = this.ctx;
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        gPanelSidebar.toggleKeepAlive(panelId);
      });
    }
  }

  private handlePopOutCommand() {
    const panelId = contextPanel()?.id;
    if (panelId) {
      this.safeExecuteCommand(() => {
        this.ctx.popOutPanel(panelId).catch((error) =>
          console.error("Pop-out failed:", error)
        );
      });
    }
  }

  private withContextPanel(callback: (panelId: string) => void) {
    const panelId = contextPanel()?.id;
    if (panelId) this.safeExecuteCommand(() => callback(panelId));
  }

  private handleMuteAppCommand(duration: MuteDuration) {
    this.withContextPanel((panelId) => muteApp(panelId, duration));
  }

  private sidebarContextMenu() {
    const [texts, setTexts] = createSignal(getTranslations());

    addI18nObserver(() => {
      setTexts(getTranslations());
    });

    return (
      <xul:popupset>
        <xul:menupopup
          id="webpanel-context"
          onPopupShowing={(e) => this.handlePopupShowing(e)}
          onPopupHiding={() => this.handlePopupHiding()}
        >
          <xul:menuitem
            id="unloadWebpanelMenu"
            data-floorp-context-menu-key="floorp.webpanel.unload"
            class="needLoadedWebpanel"
            label={texts().unload}
            accesskey="U"
            onCommand={() => this.handleUnloadCommand()}
          />
          <Show when={contextPanel()?.type === "web"}>
            <Show when={canPopOut()}>
              <xul:menuitem
                id="popOutWebpanelMenu"
                data-floorp-context-menu-key="floorp.webpanel.pop-out"
                label={texts().popOut}
                accesskey="P"
                onCommand={() => this.handlePopOutCommand()}
              />
            </Show>
            <xul:menuseparator
              data-floorp-context-menu-key="floorp.webpanel.separator-media"
              class="context-webpanel-separator"
            />
            <xul:menuitem
              id="muteMenu"
              data-floorp-context-menu-key="floorp.webpanel.mute"
              class="needLoadedWebpanel"
              label={texts().mute}
              accesskey="M"
              onCommand={() => this.handleMuteCommand()}
            />
            <Show
              when={contextPanelMutedUntil() === undefined}
              fallback={
                <xul:menuitem
                  id="unmuteAppWebpanelMenu"
                  data-floorp-context-menu-key="floorp.webpanel.unmute-app"
                  label={(texts(), unmuteLabel())}
                  onCommand={() => this.withContextPanel((id) => unmuteApp(id))}
                />
              }
            >
              <xul:menu
                id="muteAppWebpanelMenu"
                data-floorp-context-menu-key="floorp.webpanel.mute-app"
                label={texts().muteFor}
                accesskey="L"
              >
                <xul:menupopup id="muteAppWebpanelPopup">
                  <xul:menuitem
                    id="muteAppHourMenu"
                    label={texts().muteHour}
                    onCommand={() => this.handleMuteAppCommand("hour")}
                  />
                  <xul:menuitem
                    id="muteAppMorningMenu"
                    label={(texts(),
                      i18next.t(
                        morningMuteIsToday(new Date())
                          ? "panelSidebar.inbox.muteThisMorning"
                          : "panelSidebar.inbox.muteMorning",
                      ))}
                    onCommand={() => this.handleMuteAppCommand("morning")}
                  />
                  <xul:menuitem
                    id="muteAppForeverMenu"
                    label={texts().muteForever}
                    onCommand={() => this.handleMuteAppCommand("forever")}
                  />
                </xul:menupopup>
              </xul:menu>
            </Show>
            <xul:menuitem
              id="allowInFocusWebpanelMenu"
              data-floorp-context-menu-key="floorp.webpanel.allow-in-focus"
              type="checkbox"
              checked={contextPanelAllowed() || undefined}
              label={texts().allowInFocus}
              onCommand={() =>
                this.withContextPanel((id) =>
                  setPanelAllowedInFocus(id, !contextPanelAllowed())
                )}
            />
            <xul:menu
              id="changeZoomLevelMenu"
              data-floorp-context-menu-key="floorp.webpanel.zoom"
              class="needLoadedWebpanel needRunningExtensionsPanel"
              label={texts().changeZoom}
              accesskey="Z"
            >
              <xul:menupopup id="changeZoomLevelPopup">
                <xul:menuitem
                  id="zoomInMenu"
                  data-floorp-context-menu-key="floorp.webpanel.zoom-in"
                  label={texts().zoomIn}
                  accesskey="I"
                  onCommand={() => this.handleChangeZoomLevelCommand("in")}
                />
                <xul:menuitem
                  id="zoomOutMenu"
                  data-floorp-context-menu-key="floorp.webpanel.zoom-out"
                  label={texts().zoomOut}
                  accesskey="O"
                  onCommand={() => this.handleChangeZoomLevelCommand("out")}
                />
                <xul:menuitem
                  id="resetZoomMenu"
                  data-floorp-context-menu-key="floorp.webpanel.zoom-reset"
                  label={texts().resetZoom}
                  accesskey="R"
                  onCommand={() => this.handleChangeZoomLevelCommand("reset")}
                />
              </xul:menupopup>
            </xul:menu>
            <xul:menuitem
              id="changeUAWebpanelMenu"
              data-floorp-context-menu-key="floorp.webpanel.change-user-agent"
              label={texts().changeUA}
              accesskey="R"
              onCommand={() => this.handleChangeUserAgentCommand()}
            />
            <xul:menuitem
              id="keepAliveWebpanelMenu"
              data-floorp-context-menu-key="floorp.webpanel.keep-alive"
              type="checkbox"
              checked={contextPanel()?.keepAlive === true || undefined}
              label={texts().keepAlive}
              accesskey="K"
              onCommand={() => this.handleKeepAliveCommand()}
            />
            <xul:menuitem
              id="addAccountWebpanelMenu"
              data-floorp-context-menu-key="floorp.webpanel.add-account"
              label={texts().addAccount}
              accesskey="A"
              onCommand={() => this.handleAddAccountCommand()}
            />
          </Show>
          <xul:menuitem
            id="focusModeWebpanelMenu"
            data-floorp-context-menu-key="floorp.webpanel.focus-mode"
            type="checkbox"
            checked={isFocusMode() || undefined}
            label={texts().focusMode}
            accesskey="F"
            onCommand={() => this.safeExecuteCommand(toggleFocusMode)}
          />
          <xul:menuseparator
            data-floorp-context-menu-key="floorp.webpanel.separator-delete"
            class="context-webpanel-separator"
          />
          <xul:menuitem
            id="deleteWebpanelMenu"
            data-floorp-context-menu-key="floorp.webpanel.delete"
            label={texts().delete}
            accesskey="D"
            onCommand={() => this.handleDeleteCommand()}
          />
        </xul:menupopup>
      </xul:popupset>
    );
  }
}
