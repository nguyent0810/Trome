/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { launchDevPorts } from "../common/dev-port-offset.ts";
import { isTrustedStartPage } from "./NRStartPageGate.ts";

/** Launch-local dev port resolver: resolves the
 * table names to the ports this launch actually uses (offset-aware). */
const launchDevPort = launchDevPorts();

export class NRStartPageChild extends JSWindowActorChild {
  actorCreated() {
    console.debug("NRStartPageChild created!");
    const window = this.contentWindow;
    if (
      window &&
      isTrustedStartPage({
        url: window.location.href,
        isSystemPrincipal: this.document?.nodePrincipal?.isSystemPrincipal ===
          true,
        devLoaderAllowed: Services.prefs.getBoolPref(
          "nora.dev.allow_http_loader",
          false,
        ),
        devNewtabPort: launchDevPort.portString("newtab"),
      })
    ) {
      console.debug(
        `NRStartPage ${launchDevPort.portString("newtab")} ! or Chrome Page!`,
      );
      Cu.exportFunction(this.GetCurrentTopSites.bind(this), window, {
        defineAs: "NRGetCurrentTopSites",
      });
      Cu.exportFunction(this.GetFolderPathFromDialog.bind(this), window, {
        defineAs: "NRGetFolderPathFromDialog",
      });
      Cu.exportFunction(this.GetRandomImageFromFolder.bind(this), window, {
        defineAs: "NRGetRandomImageFromFolder",
      });
      Cu.exportFunction(this.FocusUrlBar.bind(this), window, {
        defineAs: "NRFocusUrlBar",
      });
      Cu.exportFunction(this.GetSocialApps.bind(this), window, {
        defineAs: "NRGetSocialApps",
      });
      Cu.exportFunction(this.OpenSocialApp.bind(this), window, {
        defineAs: "NROpenSocialApp",
      });
    }
  }

  /**
   * Social rail snapshot as JSON `{ available, apps }`. With `includeIcons`
   * every app also carries a data: favicon from Places.
   */
  GetSocialApps(
    includeIcons: boolean,
    callback: (data: string) => void = () => {},
  ) {
    this.request("NRStartPage:GetSocialApps", {
      includeIcons: includeIcons === true,
    }, callback);
  }

  /** Open a rail app in the right-hand panel; replies JSON `{ opened }`. */
  OpenSocialApp(panelId: string, callback: (data: string) => void = () => {}) {
    this.request("NRStartPage:OpenSocialApp", {
      panelId: String(panelId),
    }, callback);
  }

  /** Replies matched by id, so overlapping or late answers never cross. */
  private pending = new Map<number, (data: string) => void>();
  private nextRequestId = 1;

  private request(
    name: string,
    data: Record<string, unknown>,
    callback: (data: string) => void,
  ): void {
    const id = this.nextRequestId++;
    this.pending.set(id, callback);
    this.sendAsyncMessage(name, { ...data, id });
  }

  private settle(data: unknown): void {
    const reply = data as { id?: unknown; payload?: unknown } | null;
    if (typeof reply?.id !== "number") return;
    const callback = this.pending.get(reply.id);
    this.pending.delete(reply.id);
    callback?.(typeof reply.payload === "string" ? reply.payload : "");
  }

  didDestroy() {
    this.pending.clear();
  }

  GetCurrentTopSites(callback: (topSites: string) => void = () => {}) {
    const promise = new Promise<string>((resolve, _reject) => {
      this.resolveGetCurrentTopSites = resolve;
    });
    this.sendAsyncMessage("NRStartPage:GetCurrentTopSites");
    promise.then((topSites) => callback(topSites));
  }

  resolveGetCurrentTopSites: ((topSites: string) => void) | null = null;

  GetFolderPathFromDialog(callback: (folderPath: string) => void = () => {}) {
    const promise = new Promise<string>((resolve, _reject) => {
      this.resolveGetFolderPathFromDialog = resolve;
    });
    this.sendAsyncMessage("NRStartPage:GetFolderPathFromDialog");
    promise.then((folderPath) => callback(folderPath));
  }

  resolveGetFolderPathFromDialog: ((folderPath: string) => void) | null = null;

  GetRandomImageFromFolder(
    folderPath: string,
    callback: (image: string) => void = () => {},
  ) {
    const promise = new Promise<string>((resolve, _reject) => {
      this.resolveGetRandomImageFromFolder = resolve;
    });
    this.sendAsyncMessage("NRStartPage:GetRandomImageFromFolder", {
      folderPath,
    });
    promise.then((image) => callback(image));
  }

  resolveGetRandomImageFromFolder: ((image: string) => void) | null = null;

  FocusUrlBar() {
    this.sendAsyncMessage("NRStartPage:FocusUrlBar");
  }

  receiveMessage(message: ReceiveMessageArgument) {
    switch (message.name) {
      case "NRStartPage:GetCurrentTopSites": {
        this.resolveGetCurrentTopSites?.(message.data);
        this.resolveGetCurrentTopSites = null;
        break;
      }
      case "NRStartPage:GetFolderPathFromDialog": {
        this.resolveGetFolderPathFromDialog?.(message.data);
        this.resolveGetFolderPathFromDialog = null;
        break;
      }
      case "NRStartPage:GetRandomImageFromFolder": {
        this.resolveGetRandomImageFromFolder?.(message.data);
        this.resolveGetRandomImageFromFolder = null;
        break;
      }
      case "NRStartPage:GetSocialApps":
      case "NRStartPage:OpenSocialApp": {
        this.settle(message.data);
        break;
      }
    }
  }
  handleEvent(_event: Event): void {
    // No-op
  }
}
