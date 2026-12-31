/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { launchDevPorts } from "../common/dev-port-offset.ts";
import { isTrustedStartPage } from "./NRStartPageGate.ts";
import {
  importPasswordsCsv,
  importStatus,
  jobStatus,
  startImport,
  writeCardState,
} from "./NRStartPageImport.sys.mts";

type RailEntry = { id: string; url: string; [key: string]: unknown };

type RailWindow = Window & {
  floorpPanelSidebarSnapshot?: () => RailEntry[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
};

type PlacesFavicon = { dataURI?: nsIURI | null } | null;

const SAFE_ICON = /^(?:data:image\/|chrome:|moz-icon:)/;

/** Favicon of a page as a data: URL from Places, never from the network. */
async function localFavicon(url: string): Promise<string> {
  if (!/^https?:\/\//.test(url)) return "";
  try {
    const { PlacesUtils } = ChromeUtils.importESModule(
      "resource://gre/modules/PlacesUtils.sys.mjs",
    );
    const favicons = PlacesUtils.favicons as {
      getFaviconForPage: (uri: nsIURI) => Promise<PlacesFavicon>;
    };
    const favicon = await favicons.getFaviconForPage(Services.io.newURI(url));
    const spec = favicon?.dataURI?.spec ?? "";
    return SAFE_ICON.test(spec) ? spec : "";
  } catch {
    return "";
  }
}

export class NRStartPageParent extends JSWindowActorParent {
  private railWindow(): RailWindow | null {
    return (this.browsingContext?.topChromeWindow as RailWindow | null) ??
      null;
  }

  private reply(name: string, data: string): void {
    try {
      this.sendAsyncMessage(name, data);
    } catch (error) {
      // A page may close or navigate away while its request is in flight.
      if (!(error instanceof DOMException && error.name === "InvalidStateError")) {
        throw error;
      }
    }
  }

  /** Only the start page may use this actor (see NRStartPageGate). */
  private fromStartPage(): boolean {
    const manager = this.manager as
      | {
        documentURI?: nsIURI | null;
        documentPrincipal?: nsIPrincipal | null;
      }
      | null;
    return isTrustedStartPage({
      url: manager?.documentURI?.spec ?? "",
      isSystemPrincipal: manager?.documentPrincipal?.isSystemPrincipal === true,
      devLoaderAllowed: Services.prefs.getBoolPref(
        "nora.dev.allow_http_loader",
        false,
      ),
      devNewtabPort: launchDevPorts().portString("newtab"),
    });
  }

  /** Reply to an id-tagged request so the child can match it. */
  private replyTo(name: string, data: unknown, payload: unknown): void {
    const id = (data as { id?: unknown } | null)?.id;
    try {
      this.sendAsyncMessage(name, {
        id: typeof id === "number" ? id : -1,
        payload: JSON.stringify(payload),
      });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "InvalidStateError")) {
        throw error;
      }
    }
  }

  async receiveMessage(message: ReceiveMessageArgument) {
    if (!this.fromStartPage()) {
      console.warn(
        `[NRStartPageParent] Ignored ${message.name} from a page that is not the start page`,
      );
      return;
    }
    switch (message.name) {
      case "NRStartPage:GetCurrentTopSites": {
        // Debug: Log that we received the message to get current top sites
        const { NewTabUtils } = ChromeUtils.importESModule(
          "resource://gre/modules/NewTabUtils.sys.mjs",
        );
        const { AboutNewTab } = ChromeUtils.importESModule(
          "resource:///modules/AboutNewTab.sys.mjs",
        );
        let topSites = [];
        try {
          const aboutNewTabSites = AboutNewTab.getTopSites();

          if (aboutNewTabSites.length > 0) {
            topSites = aboutNewTabSites;
          } else {
            topSites = await NewTabUtils.activityStreamLinks.getTopSites();
          }
        } catch (e) {
          console.error(
            "[NRStartPageParent] Error while getting top sites:",
            e,
          );
        }

        // Fill missing icons from Places so the page never fetches remote
        // favicons.
        const withIcons = await Promise.all(
          (topSites as { url?: string; favicon?: string }[]).map(
            async (site) => {
              if (
                typeof site?.url !== "string" ||
                SAFE_ICON.test(site.favicon ?? "")
              ) {
                return site;
              }
              const favicon = await localFavicon(site.url);
              return favicon ? { ...site, favicon } : site;
            },
          ),
        );

        this.reply(
          "NRStartPage:GetCurrentTopSites",
          JSON.stringify({
            topsites: withIcons,
          }),
        );
        break;
      }

      case "NRStartPage:GetSocialApps": {
        const includeIcons = message.data?.includeIcons === true;
        const snapshot = this.railWindow()?.floorpPanelSidebarSnapshot;
        if (typeof snapshot !== "function") {
          this.replyTo("NRStartPage:GetSocialApps", message.data, {
            available: false,
            apps: [],
          });
          break;
        }
        let apps: RailEntry[] = [];
        try {
          apps = snapshot();
        } catch (e) {
          console.error("[NRStartPageParent] Social rail snapshot failed:", e);
        }
        if (includeIcons) {
          apps = await Promise.all(
            apps.map(async (app) => ({
              ...app,
              icon: await localFavicon(app.url),
            })),
          );
        }
        this.replyTo("NRStartPage:GetSocialApps", message.data, {
          available: true,
          apps,
        });
        break;
      }

      case "NRStartPage:OpenSocialApp": {
        let opened = false;
        try {
          const open = this.railWindow()?.floorpPanelSidebarOpen;
          if (typeof open === "function") {
            opened = open(String(message.data?.panelId ?? ""));
          }
        } catch (e) {
          console.error("[NRStartPageParent] Opening social app failed:", e);
        }
        this.replyTo("NRStartPage:OpenSocialApp", message.data, { opened });
        break;
      }

      case "NRStartPage:ImportStatus": {
        let reply: unknown = { state: "", busy: false, profiles: [] };
        try {
          reply = await importStatus(message.data?.force === true);
        } catch (e) {
          console.error("[NRStartPageParent] Import status failed:", e);
        }
        this.replyTo("NRStartPage:ImportStatus", message.data, reply);
        break;
      }

      case "NRStartPage:ImportStart": {
        const reply = await startImport(message.data?.request ?? null);
        this.replyTo("NRStartPage:ImportStart", message.data, reply);
        break;
      }

      case "NRStartPage:ImportJob": {
        const reply = jobStatus(message.data?.ack === true);
        this.replyTo("NRStartPage:ImportJob", message.data, reply);
        break;
      }

      case "NRStartPage:ImportPasswordsCsv": {
        let reply: unknown = { status: "error" };
        try {
          const path = await this.pickCsvFile();
          reply = path ? await importPasswordsCsv(path) : {
            status: "cancelled",
          };
        } catch (e) {
          console.error("[NRStartPageParent] CSV import failed:", e);
        }
        this.replyTo("NRStartPage:ImportPasswordsCsv", message.data, reply);
        break;
      }

      case "NRStartPage:ImportSetState": {
        const saved = writeCardState(message.data?.state);
        this.replyTo("NRStartPage:ImportSetState", message.data, { saved });
        break;
      }

      case "NRStartPage:OpenSync": {
        try {
          const win = this.browsingContext?.topChromeWindow as
            | (Window & { openPreferences?: (pane: string) => void })
            | null;
          win?.openPreferences?.("paneSync");
        } catch (e) {
          console.error("[NRStartPageParent] Opening sync failed:", e);
        }
        break;
      }

      case "NRStartPage:GetFolderPathFromDialog": {
        const folderPicker = Cc["@mozilla.org/filepicker;1"].createInstance(
          Ci.nsIFilePicker,
        );
        const mode = Ci.nsIFilePicker.modeGetFolder;

        folderPicker.init(
          this.browsingContext,
          "Floorp",
          mode,
        );
        folderPicker.appendFilters(Ci.nsIFilePicker.filterAll);
        const result = await new Promise((resolve) =>
          folderPicker.open(resolve)
        );

        if (result == folderPicker.returnOK) {
          const file = folderPicker.file;
          const path = file.path;
          this.reply(
            "NRStartPage:GetFolderPathFromDialog",
            JSON.stringify({
              success: true,
              path,
            }),
          );
        } else {
          this.reply(
            "NRStartPage:GetFolderPathFromDialog",
            JSON.stringify({
              success: false,
            }),
          );
        }
        break;
      }

      case "NRStartPage:GetRandomImageFromFolder": {
        const { folderPath } = message.data;
        const directory = Cc["@mozilla.org/file/local;1"].createInstance(
          Ci.nsIFile,
        );
        directory.initWithPath(folderPath.toString());

        if (!directory.exists() || !directory.isDirectory()) {
          this.reply(
            "NRStartPage:GetRandomImageFromFolder",
            JSON.stringify({
              success: false,
              image: null,
            }),
          );
          break;
        }

        const imageFiles: nsIFile[] = [];
        const entries = directory.directoryEntries;
        const imageExtensions = [
          ".jpg",
          ".jpeg",
          ".png",
          ".gif",
          ".webp",
          ".avif",
          ".bmp",
        ];

        while (entries.hasMoreElements()) {
          const file = entries.getNext().QueryInterface(Ci.nsIFile);
          const fileName = file.leafName.toLowerCase();

          if (imageExtensions.some((ext) => fileName.endsWith(ext))) {
            imageFiles.push(file);
          }
        }

        if (imageFiles.length === 0) {
          this.reply(
            "NRStartPage:GetRandomImageFromFolder",
            JSON.stringify({
              success: false,
              image: null,
            }),
          );
          break;
        }

        const randomIndex = Math.floor(Math.random() * imageFiles.length);
        const randomFile = imageFiles[randomIndex];

        try {
          const dataUrl = this.fileToDataURL(randomFile);
          if (dataUrl) {
            this.reply(
              "NRStartPage:GetRandomImageFromFolder",
              JSON.stringify({
                success: true,
                image: dataUrl,
                fileName: randomFile.leafName,
              }),
            );
          } else {
            this.reply(
              "NRStartPage:GetRandomImageFromFolder",
              JSON.stringify({
                success: false,
                image: null,
              }),
            );
          }
        } catch (e) {
          console.error("Error converting file to data URL:", e);
          this.reply(
            "NRStartPage:GetRandomImageFromFolder",
            JSON.stringify({
              success: false,
              image: null,
            }),
          );
        }
        break;
      }

      case "NRStartPage:FocusUrlBar": {
        try {
          const win = this.browsingContext?.topChromeWindow;
          if (win && win.document) {
            const locationCommand = win.document.getElementById(
              "Browser:OpenLocation",
            ) as Element & { doCommand?: () => void };
            if (locationCommand && locationCommand.doCommand) {
              locationCommand.doCommand();
            }
          }
        } catch (e) {
          console.error("[NRStartPageParent] Error focusing URL bar:", e);
        }
        break;
      }
    }
  }

  /** The CSV (or TSV) file the user picks, or null when cancelled. */
  private async pickCsvFile(): Promise<string | null> {
    const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
      Ci.nsIFilePicker,
    );
    picker.init(
      this.browsingContext as BrowsingContext,
      "Trome",
      Ci.nsIFilePicker.modeOpen as number,
    );
    picker.appendFilter("CSV", "*.csv; *.tsv");
    const result = await new Promise((resolve) => picker.open(resolve));
    if (result !== picker.returnOK || !picker.file) return null;
    const path = picker.file.path;
    return /\.(csv|tsv)$/i.test(path) ? path : null;
  }

  fileToDataURL(file: nsIFile): string | null {
    try {
      let mimeType = "";
      const fileName = file.leafName.toLowerCase();
      if (fileName.endsWith(".jpg") || fileName.endsWith(".jpeg")) {
        mimeType = "image/jpeg";
      } else if (fileName.endsWith(".png")) {
        mimeType = "image/png";
      } else if (fileName.endsWith(".gif")) {
        mimeType = "image/gif";
      } else if (fileName.endsWith(".webp")) {
        mimeType = "image/webp";
      } else if (fileName.endsWith(".avif")) {
        mimeType = "image/avif";
      } else if (fileName.endsWith(".bmp")) {
        mimeType = "image/bmp";
      } else {
        return null;
      }

      const fileInputStream = Cc["@mozilla.org/network/file-input-stream;1"]
        .createInstance(
          Ci.nsIFileInputStream,
        );
      fileInputStream.init(file, 0x01, 0, 0);

      const binaryInputStream = Cc["@mozilla.org/binaryinputstream;1"]
        .createInstance(
          Ci.nsIBinaryInputStream,
        );
      binaryInputStream.setInputStream(fileInputStream);

      const fileSize = file.fileSize;
      const data = binaryInputStream.readBytes(fileSize);

      const base64 = btoa(data);

      return `data:${mimeType};base64,${base64}`;
    } catch (e) {
      console.error("Error in fileToDataURL:", e);
      return null;
    }
  }
}
