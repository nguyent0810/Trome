import { rpc } from "@/lib/rpc/rpc.ts";
import { callNRWithRetry } from "@/utils/nrRetry.ts";
import {
  migrateNewTabSettings,
  NEWTAB_SETTINGS_VERSION,
} from "@/utils/settingsMigration.ts";

declare global {
  interface Window {
    NRGetFolderPathFromDialog: (callback: (data: string) => void) => void;
    NRGetRandomImageFromFolder: (
      folderPath: string,
      callback: (data: string) => void,
    ) => void;
  }
}

export interface PinnedSite {
  url: string;
  title: string;
}

export interface NewTabSettings {
  /** Saved-shape version, see settingsMigration.ts. */
  version?: number;
  components: {
    topSites: boolean;
    clock: boolean;
    searchBar?: boolean;
    /** Trome Home "Waiting for you" card (social rail unread counts). */
    socialApps?: boolean;
    /** Trome Home grid of every social rail app; off by default. */
    appGrid?: boolean;
    /** Trome Home "Continue" card (recent tabs and tab groups). */
    continueCard?: boolean;
    /** Lunar date under the Trome Home clock. */
    lunarDate?: boolean;
    firefoxLayout?: boolean;
  };
  background: {
    type: "none" | "random" | "custom" | "folderPath" | "floorp";
    customImage: string | null;
    fileName: string | null;
    folderPath?: string | null;
    selectedFloorp?: string | null;
    slideshowEnabled?: boolean;
    slideshowInterval?: number;
  };
  searchBar: {
    searchEngine: string;
  };
  topSites: {
    pinned: PinnedSite[];
    blocked: string[];
  };
}

export interface FolderPathResult {
  path: string | null;
  success: boolean;
}

export interface RandomImageResult {
  image: string | null;
  fileName: string | null;
  success: boolean;
}

export const DEFAULT_SUGGESTED_SITES: PinnedSite[] = [
  { url: "https://www.youtube.com/", title: "YouTube" },
  { url: "https://www.google.com/", title: "Google" },
  { url: "https://drive.google.com/", title: "Google Drive" },
  { url: "https://vi.wikipedia.org/", title: "Wikipedia" },
  { url: "https://shopee.vn/", title: "Shopee" },
];

// Trome Home defaults: its own layout, no network background, no sponsored
// pins.
const DEFAULT_SETTINGS: NewTabSettings = {
  version: NEWTAB_SETTINGS_VERSION,
  components: {
    topSites: true,
    clock: true,
    searchBar: true,
    socialApps: true,
    appGrid: false,
    continueCard: true,
    lunarDate: true,
    firefoxLayout: false,
  },
  background: {
    type: "none",
    customImage: null,
    fileName: null,
    folderPath: null,
    selectedFloorp: null,
    slideshowEnabled: false,
    slideshowInterval: 30,
  },
  searchBar: {
    searchEngine: "default",
  },
  topSites: {
    pinned: [],
    blocked: [],
  },
};

let savePromise: Promise<void> | null = null;

export async function saveNewTabSettings(
  settings: Partial<NewTabSettings>,
): Promise<void> {
  try {
    if (savePromise) {
      await savePromise;
    }

    savePromise = (async () => {
      const current = await getNewTabSettings();

      const newSettings = {
        ...current,
        ...settings,
        components: {
          ...current.components,
          ...(settings.components as object),
        },
        background: {
          ...current.background,
          ...(settings.background as object),
        },
        searchBar: { ...current.searchBar, ...(settings.searchBar as object) },
        topSites: { ...current.topSites, ...(settings.topSites as object) },
      };

      await rpc.setStringPref(
        "floorp.newtab.configs",
        JSON.stringify(newSettings),
      );
    })();

    await savePromise;
  } catch (e) {
    console.error("Failed to save newtab settings:", e);
    throw e;
  } finally {
    savePromise = null;
  }
}

export async function getNewTabSettings(): Promise<NewTabSettings> {
  try {
    const result = await rpc.getStringPref("floorp.newtab.configs");
    if (!result) {
      return DEFAULT_SETTINGS;
    }

    const { settings, changed } = migrateNewTabSettings(JSON.parse(result));
    if (changed) {
      // Persist once; later reads see the stamped version and skip this.
      try {
        await rpc.setStringPref(
          "floorp.newtab.configs",
          JSON.stringify(settings),
        );
      } catch (e) {
        console.error("Failed to save migrated newtab settings:", e);
      }
    }
    const mergedSettings = {
      ...DEFAULT_SETTINGS,
      ...settings,
      components: {
        ...DEFAULT_SETTINGS.components,
        ...(settings.components as object),
      },
      background: {
        ...DEFAULT_SETTINGS.background,
        ...(settings.background as object),
      },
      searchBar: {
        ...DEFAULT_SETTINGS.searchBar,
        ...(settings.searchBar as object),
      },
      topSites: {
        ...DEFAULT_SETTINGS.topSites,
        ...(settings.topSites as object),
      },
    };

    return mergedSettings;
  } catch (e) {
    console.error("Failed to load newtab settings:", e);
    return DEFAULT_SETTINGS;
  }
}

export async function getFolderPathFromDialog(): Promise<FolderPathResult> {
  try {
    return await callNRWithRetry<FolderPathResult>(
      (cb) => (globalThis as unknown as Window).NRGetFolderPathFromDialog(cb),
      (data) => JSON.parse(data),
      {
        retries: 3,
        timeoutMs: 5000,
        delayMs: 400,
        shouldRetry: (v) => !v || v.success === false,
      },
    );
  } catch (e) {
    console.error("Failed to get folder path from dialog:", e);
    return { path: null, success: false };
  }
}

export async function getRandomImageFromFolder(
  folderPath: string,
): Promise<RandomImageResult> {
  try {
    return await callNRWithRetry<RandomImageResult>(
      (cb) =>
        (globalThis as unknown as Window).NRGetRandomImageFromFolder(
          folderPath,
          cb,
        ),
      (data) => JSON.parse(data),
      {
        retries: 3,
        timeoutMs: 5000,
        delayMs: 400,
        shouldRetry: (v) => !v || v.success === false,
      },
    );
  } catch (e) {
    console.error("Failed to get random image from folder:", e);
    return { image: null, fileName: null, success: false };
  }
}
