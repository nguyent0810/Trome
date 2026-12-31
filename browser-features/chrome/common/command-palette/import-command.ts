// SPDX-License-Identifier: MPL-2.0

/**
 * "Import from Chrome…": opens Trome Home with its import sheet
 * (`about:home#import`), the same sheet the Home card opens.
 */

import i18next from "i18next";
import type { PaletteCommand } from "./types.ts";

export const IMPORT_COMMAND_ID = "trome-import-browser-data";
export const IMPORT_URL = "about:home#import";

type OpenWindow = Window & {
  openTrustedLinkIn?: (url: string, where: string) => void;
};

export function importBrowserDataCommand(): PaletteCommand {
  const label = i18next.t("commandPalette.trome.importData", {
    defaultValue: "Import from Chrome…",
  });
  const description = i18next.t("commandPalette.trome.importDataDescription", {
    defaultValue:
      "Bookmarks, passwords and history from Chrome, Edge, Brave, Opera or Vivaldi",
  });
  return {
    id: IMPORT_COMMAND_ID,
    label,
    description,
    category: "tools",
    keywords: [
      "import",
      "chrome",
      "edge",
      "brave",
      "opera",
      "vivaldi",
      "migrate",
      "bookmarks",
      "passwords",
      "nhap",
      "chuyen du lieu",
      "dau trang",
      "mat khau",
    ],
    fn: (win: Window) => {
      (win as OpenWindow).openTrustedLinkIn?.(IMPORT_URL, "tab");
    },
  };
}
