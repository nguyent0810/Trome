/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

import {
  effectiveReleaseNotesMode,
  RELEASE_NOTES_PREFS,
  releaseNotesAudience,
  releaseNotesUrl,
  shouldShowReleaseNotesChoice,
} from "../common/release-notes.ts";
import { launchDevPorts } from "../common/dev-port-offset.ts";
import {
  loadWhenAnyPrefOn,
  OS_MODULE_PREFS,
} from "../common/os-module-gate.ts";
import {
  PWA_ENABLED_DEFAULT,
  PWA_ENABLED_PREF,
} from "../common/feature-load-plan.ts";
import {
  EXPERIMENTS_ENABLED_DEFAULT,
  EXPERIMENTS_ENABLED_PREF,
} from "./experiments/network-policy.ts";
import {
  experimentsNeedStartup,
  shouldTurnOffAutoEnabledWebApps,
  WEB_APPS_DEFAULT_MIGRATION_PREF,
} from "../common/startup-gates.ts";

const REMOTE_NOTIFICATIONS_PREF = "floorp.notifications.enabled";
const FLOORP_OS_ENABLED_PREF = "floorp.os.enabled";

const prefPort = {
  readBool: (name: string) => Services.prefs.getBoolPref(name, false),
  addObserver: (name: string, callback: () => void) =>
    Services.prefs.addObserver(name, callback),
  removeObserver: (name: string, callback: () => void) =>
    Services.prefs.removeObserver(name, callback),
};

/** Launch-local dev port resolver: dev/test URLs of
 * this launch resolve to the ports actually in use, not the base table. */
const launchDevPort = launchDevPorts();

// Floorp's mode-aware startup opens the versioned release notes. Firefox's
// separate milestone-update page ignores that choice and can open a second tab.
// Set the default before command-line startup; preserve explicit user overrides.
Services.prefs.getDefaultBranch("").setStringPref(
  "startup.homepage_override_url",
  "",
);

// Keep the existing browser UI during the Firefox 157 transition. Locking the
// preferences masks a profile's prior Nova opt-in without deleting it.
for (
  const pref of [
    "browser.nova.enabled",
    "browser.newtabpage.activity-stream.nova.enabled",
  ]
) {
  Services.prefs.getDefaultBranch("").setBoolPref(pref, false);
  Services.prefs.lockPref(pref);
}

// Web apps are off unless the user turns them on (Hub > Web apps). Every
// reader (loader, actors, SsbRestart, the Hub) sees this default.
Services.prefs.getDefaultBranch("").setBoolPref(
  PWA_ENABLED_PREF,
  PWA_ENABLED_DEFAULT,
);
turnOffAutoEnabledWebAppsOnce();

/**
 * Floorp's PWA module wrote `floorp.browser.ssb.enabled=true` as a user value
 * on first run, so profiles that never used web apps keep them on. Once per
 * profile, drop that value when no web app is installed.
 */
function turnOffAutoEnabledWebAppsOnce(): void {
  try {
    if (Services.prefs.getBoolPref(WEB_APPS_DEFAULT_MIGRATION_PREF, false)) {
      return;
    }
    const store = Services.dirsvc.get("ProfD", Ci.nsIFile);
    store.append("ssb");
    store.append("ssb.json");
    const storeBytes = store.exists() ? store.fileSize : 0;
    Services.prefs.setBoolPref(WEB_APPS_DEFAULT_MIGRATION_PREF, true);
    if (
      shouldTurnOffAutoEnabledWebApps({
        hasUserValue: Services.prefs.prefHasUserValue(PWA_ENABLED_PREF),
        value: Services.prefs.getBoolPref(PWA_ENABLED_PREF, false),
        storeBytes,
      })
    ) {
      Services.prefs.clearUserPref(PWA_ENABLED_PREF);
    }
  } catch (error) {
    console.error("[NoranekoStartup] Web app default migration failed:", error);
  }
}

function webAppsEnabled(): boolean {
  return Services.prefs.getBoolPref(PWA_ENABLED_PREF, PWA_ENABLED_DEFAULT);
}

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs",
);

const { NoranekoConstants } = ChromeUtils.importESModule(
  "resource://noraneko/modules/NoranekoConstants.sys.mjs",
);

const { setTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs",
);

function installFloorpIPProtectionUIEarly(): boolean {
  try {
    const { FloorpIPProtectionUI } = ChromeUtils.importESModule(
      "resource://noraneko/modules/ipprotection/FloorpIPProtectionUI.sys.mjs",
    );
    return FloorpIPProtectionUI.installEarly();
  } catch (error) {
    console.error(
      "[FloorpIPProtectionUI] Failed to install the early runtime adapter:",
      error,
    );
    return false;
  }
}

const isFloorpIPProtectionUIReady = installFloorpIPProtectionUIEarly();

export const env = Services.env;
export const isMainBrowser = env.get("MOZ_BROWSER_TOOLBOX_PORT") === "";

export let isFirstRun = false;
export let isUpdated = false;

/**
 * Get nsIComponentRegistrar from Components.manager via QueryInterface.
 * Components.manager needs explicit QI to access registerFactory.
 */
function getComponentRegistrar(): nsIComponentRegistrar | null {
  try {
    const cm = Components.manager;
    if (cm === undefined || cm === null) {
      return null;
    }
    // Components.manager has QueryInterface at runtime but TypeScript defs don't reflect it
    const maybeQI =
      (cm as unknown as { QueryInterface?: (iid: nsIID) => unknown })
        .QueryInterface;
    if (typeof maybeQI !== "function") {
      return null;
    }
    return maybeQI.call(cm, Ci.nsIComponentRegistrar) as nsIComponentRegistrar;
  } catch (e) {
    console.error("[NoranekoStartup] Failed to get nsIComponentRegistrar:", e);
    return null;
  }
}

const executedFunctions = new Set<string>();
const RELEASE_NOTES_URL = releaseNotesUrl(
  AppConstants.MOZ_UPDATE_CHANNEL,
  NoranekoConstants.version2,
);

export function executeOnce(id: string, callback: () => void): boolean {
  if (executedFunctions.has(id)) {
    return false;
  }

  callback();

  executedFunctions.add(id);
  return true;
}

function initializeVersionInfo(): void {
  isFirstRun = !Services.prefs.getStringPref(
    "browser.startup.homepage_override.mstone",
    undefined,
  );

  const nowVersion = AppConstants.MOZ_APP_VERSION_DISPLAY;
  const oldVersionPref = Services.prefs.getStringPref(
    "floorp.startup.oldVersion",
    undefined,
  );

  if (oldVersionPref !== nowVersion && !isFirstRun) {
    isUpdated = true;
  }

  if (!Services.prefs.prefHasUserValue(RELEASE_NOTES_PREFS.audience)) {
    Services.prefs.setStringPref(
      RELEASE_NOTES_PREFS.audience,
      releaseNotesAudience(
        isFirstRun,
        oldVersionPref,
        Services.prefs.getBoolPref("floorp.browser.welcome.page.shown", false),
      ),
    );
  }

  Services.prefs.setStringPref("floorp.startup.oldVersion", nowVersion);
}

export function onFinalUIStartup(): void {
  Services.obs.removeObserver(onFinalUIStartup, "final-ui-startup");

  createDefaultUserChromeFiles().catch((error) => {
    console.error("Failed to create default userChrome files:", error);
  });

  openReleaseNotesInRecentWindow()
    .catch(console.error)
    .then(showReleaseNotesChoice)
    .catch(console.error);

  // Floorp OS APIs and the localhost server (~240 KB of modules) are only
  // useful with Floorp OS or MCP on. Both are off by default, so import them
  // then, or the first time either pref is switched on.
  loadWhenAnyPrefOn(OS_MODULE_PREFS, {
    readBool: (name) => Services.prefs.getBoolPref(name, false),
    addObserver: (name, callback) => Services.prefs.addObserver(name, callback),
    removeObserver: (name, callback) =>
      Services.prefs.removeObserver(name, callback),
  }, () => {
    ChromeUtils.importESModule(
      "resource://noraneko/modules/os-apis/OSGlue.sys.mjs",
    );
    // The server observes its prefs itself from here on.
    ChromeUtils.importESModule(
      "resource://noraneko/modules/os-server/server.sys.mjs",
    );
  });
  // init i18n
  ChromeUtils.importESModule(
    "resource://noraneko/modules/i18n/I18n-Utils.sys.mjs",
  );

  // Floorp's notification feed is off in Trome; import the service only
  // once the user opts in (it then observes the pref itself).
  loadWhenAnyPrefOn([REMOTE_NOTIFICATIONS_PREF], prefPort, () => {
    try {
      const { FloorpRemoteNotificationService } = ChromeUtils.importESModule(
        "resource://noraneko/modules/remote-notifications/FloorpRemoteNotificationService.sys.mjs",
      ) as {
        FloorpRemoteNotificationService: { init: () => Promise<void> };
      };
      FloorpRemoteNotificationService.init().catch((error) => {
        console.error(
          "[NoranekoStartup] remote notification startup failed:",
          error,
        );
      });
    } catch (error) {
      console.error(
        "[NoranekoStartup] remote notification module load failed:",
        error,
      );
    }
  });
}

async function openReleaseNotesInRecentWindow(): Promise<void> {
  if (RELEASE_NOTES_URL === null) return;
  const { SessionStore } = await ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
  );

  await SessionStore.promiseInitialized;

  if (
    !isUpdated ||
    effectiveReleaseNotesMode(
        Services.prefs.getStringPref(RELEASE_NOTES_PREFS.mode, "blocking"),
        Services.prefs.getBoolPref(RELEASE_NOTES_PREFS.confirmed, false),
      ) ===
      "disabled"
  ) {
    return;
  }

  const recentWindow = Services.wm.getMostRecentWindow(
    "navigator:browser",
  ) as Window | null;

  if (!recentWindow) {
    console.warn("[NoranekoStartup] No recent window found");
    return;
  }

  const tabBrowser = recentWindow.gBrowser;
  const newTab = tabBrowser.addTab(RELEASE_NOTES_URL, {
    relatedToCurrent: false,
    inBackground: false,
    skipAnimation: false,
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });

  const WORKSPACE_TAB_ATTRIBUTION_ID = "floorpWorkspaceId";
  let currentWorkspaceID: string | null = null;

  // Poll for workspacesFuncs if not immediately available or if ID is missing.
  // We'll give it a few tries (e.g. up to 2 seconds) to let WorkspacesService initialize.
  const waitForWorkspaceID = async (): Promise<string | null> => {
    let attempts = 0;
    while (attempts < 20) {
      const funcs = (recentWindow as Window).workspacesFuncs;
      if (funcs?.getSelectedWorkspaceID) {
        try {
          const id = funcs.getSelectedWorkspaceID();
          if (id) return id;
        } catch (e) {
          console.error("[NoranekoStartup] Failed to get workspace ID", e);
        }
      }
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }
    return null;
  };

  currentWorkspaceID = await waitForWorkspaceID();

  if (currentWorkspaceID) {
    try {
      newTab.setAttribute(WORKSPACE_TAB_ATTRIBUTION_ID, currentWorkspaceID);
    } catch (e) {
      console.error(
        "[NoranekoStartup] Failed to set workspace for release notes tab",
        e,
      );
    }
  } else {
    console.warn(
      "[NoranekoStartup] Workspaces service not ready or no ID found, tab may open in default workspace.",
    );
  }

  tabBrowser.selectedTab = newTab;
}

function showReleaseNotesChoice(): void {
  if (RELEASE_NOTES_URL === null) return;
  if (
    !shouldShowReleaseNotesChoice(
      Services.prefs.getStringPref(RELEASE_NOTES_PREFS.audience, "existing"),
      Services.prefs.getBoolPref(RELEASE_NOTES_PREFS.confirmed, false),
      Services.prefs.getBoolPref(RELEASE_NOTES_PREFS.promptShown, false),
    )
  ) {
    return;
  }

  const recentWindow = Services.wm.getMostRecentWindow(
    "navigator:browser",
  ) as Window | null;
  if (!recentWindow) return;
  const tab = recentWindow.gBrowser.addTab("about:welcome?releaseNotes=1", {
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
  });
  const workspaceID = recentWindow.workspacesFuncs?.getSelectedWorkspaceID?.();
  if (workspaceID) tab.setAttribute("floorpWorkspaceId", workspaceID);
  recentWindow.gBrowser.selectedTab = tab;
  Services.prefs.setBoolPref(RELEASE_NOTES_PREFS.promptShown, true);
}

async function createDefaultUserChromeFiles(): Promise<void> {
  const chromeDir = PathUtils.join(
    Services.dirsvc.get("ProfD", Ci.nsIFile).path,
    "chrome",
  );
  const chromeExists = await IOUtils.exists(chromeDir);

  if (!chromeExists) {
    const userChromeCssPath = PathUtils.join(chromeDir, "userChrome.css");
    const userContentCssPath = PathUtils.join(chromeDir, "userContent.css");

    await IOUtils.writeUTF8(
      userChromeCssPath,
      `
/*************************************************************************************************************************************************************************************************************************************************************

"userChrome.css" is a custom CSS file that can be used to specify CSS style rules for Floorp's interface (NOT internal site) using "chrome" privileges.
For instance, if you want to hide the tab bar, you can use the following CSS rule:

**************************************
#TabsToolbar {                       *
    display: none !important;        *
}                                    *
**************************************

NOTE: You can use the userChrome.css file without change preferences (about:config)

Quote: https://userChrome.org | https://github.com/topics/userchrome 

************************************************************************************************************************************************************************************************************************************************************/

@charset "UTF-8";
@-moz-document url(chrome://browser/content/browser.xhtml) {
/* Please write your custom CSS under this line*/


}
`,
    );

    await IOUtils.writeUTF8(
      userContentCssPath,
      `
/*************************************************************************************************************************************************************************************************************************************************************

"userContent.css" is a custom CSS file that can be used to specify CSS style rules for Floorp's internal site using "chrome" privileges.
For instance, if you want to apply CSS at "about:newtab" and "about:home", you can use the following CSS rule:

***********************************************************************
@-moz-document url-prefix("about:newtab"), url-prefix("about:home") { *
                                                                      *
* Write your css *                                                    *
                                                                      *
}                                                                     *
***********************************************************************

NOTE: You can use the userContent.css file without change preferences (about:config)

************************************************************************************************************************************************************************************************************************************************************/

@charset "UTF-8";
/* Please write your custom CSS under this line*/
`,
    );
  }
}

/**
 * Whether a packaged chrome:// page exists. Dev launches register no chrome
 * package for the pages (they are served by Vite), so the lookup throws.
 * Synchronous: it replaced a fetch() of each page at every startup.
 */
function isResourceAvailable(url: string): boolean {
  try {
    const resolved = Cc["@mozilla.org/chrome/chrome-registry;1"]
      .getService(Ci.nsIChromeRegistry)
      .convertChromeURL(Services.io.newURI(url));
    if (resolved.schemeIs("file")) {
      // An explicit QI: the URI comes back as nsIURI, and `.file` is only
      // on nsIFileURL. A failed QI throws into the catch (not available).
      const fileUrl = resolved.QueryInterface!(Ci.nsIFileURL) as nsIFileURL;
      return fileUrl.file.exists();
    }
    // Packaged builds resolve into omni.ja.
    return true;
  } catch {
    return false;
  }
}

// Only for dev build: point about:newtab at the Vite server when the
// packaged page is missing.
function setupNoranekoNewTab(): void {
  if (isResourceAvailable("chrome://noraneko-newtab/content/index.html")) {
    return;
  }
  const { AboutNewTab } = ChromeUtils.importESModule(
    "resource:///modules/AboutNewTab.sys.mjs",
  );
  AboutNewTab.newTabURL = launchDevPort.httpOrigin("newtab", "/");
}

function checkNewtabUserPreference(): boolean {
  if (
    isResourceAvailable("chrome://noraneko-newtab/content/index.html") === false
  ) {
    // If chrome resource is missing, we might be in dev mode with localhost
    // For specific check, we assume false here unless we want to check localhost too.
    // However, the original code returned false if file check failed.
    return false;
  }

  const result = Services.prefs.getStringPref(
    "floorp.design.configs",
    undefined,
  );

  if (!result) {
    return true;
  }

  const data = JSON.parse(result);

  return !data.uiCustomization.disableFloorpStart;
}

/* Register Custom About Pages
 *
 * Credits: angelbruni/Geckium on GitHub
 * This code is the TypeScript version of the original JavaScript code.
 *
 * File referred: https://github.com/angelbruni/Geckium/blob/main/Profile%20Folder/chrome/JS/Geckium_aboutPageRegisterer.uc.js
 */

const getCustomAboutPages = (): Record<string, string> => {
  const customAboutPages: Record<string, string> = {
    hub: "chrome://noraneko-settings/content/index.html",
    welcome: "chrome://noraneko-welcome/content/index.html",
  };

  // Check and fallback for Dev Mode
  if (!isResourceAvailable(customAboutPages.hub)) {
    customAboutPages.hub = launchDevPort.httpOrigin("settings", "/");
  }
  if (!isResourceAvailable(customAboutPages.welcome)) {
    customAboutPages.welcome = launchDevPort.httpOrigin("welcome", "/");
  }

  if (checkNewtabUserPreference()) {
    customAboutPages["newtab"] = "chrome://noraneko-newtab/content/index.html";
    customAboutPages["home"] = "chrome://noraneko-newtab/content/index.html";
    // Fallback for newtab in about pages map (though AboutNewTab handles the actual newtab url)
    if (!isResourceAvailable(customAboutPages["newtab"])) {
      const localhostNewTab = launchDevPort.httpOrigin("newtab", "/");
      customAboutPages["newtab"] = localhostNewTab;
      customAboutPages["home"] = localhostNewTab;
    }
  }

  return customAboutPages;
};

class CustomAboutPage {
  private _uri: nsIURI;

  constructor(urlString: string) {
    this._uri = Services.io.newURI(urlString);
  }

  get uri(): nsIURI {
    return this._uri;
  }

  newChannel(_uri: nsIURI, loadInfo: nsILoadInfo): nsIChannel {
    const query = _uri.query ? `?${_uri.query}` : "";
    const ref = _uri.ref ? `#${_uri.ref}` : "";
    const targetUri = Services.io.newURI(`${this.uri.spec}${query}${ref}`);
    const new_ch = Services.io.newChannelFromURIWithLoadInfo(
      targetUri,
      loadInfo,
    );
    new_ch.owner = Services.scriptSecurityManager.getSystemPrincipal();
    return new_ch;
  }

  getURIFlags(_uri: nsIURI): number {
    if (!this.uri) {
      throw new Error("URI is not defined");
    }

    return (
      (Ci.nsIAboutModule.ALLOW_SCRIPT as number) |
      (Ci.nsIAboutModule.IS_SECURE_CHROME_UI as number)
    );
  }

  getChromeURI(_uri: nsIURI): nsIURI {
    return this.uri;
  }

  QueryInterface = ChromeUtils.generateQI(["nsIAboutModule"]);
}

function registerCustomAboutPages(): void {
  const customAboutPages = getCustomAboutPages();
  // Newtab's resource mapping and Activity Stream share the native readiness signal.
  const newTabRedirector = customAboutPages.newtab
    ? Cc["@mozilla.org/network/protocol/about;1?what=newtab"]
      .getService(Ci.nsIAboutModule).wrappedJSObject
    : undefined;

  for (const aboutKey in customAboutPages) {
    const AboutModuleFactory: nsIFactory = {
      createInstance<T extends nsIID>(iid: T): nsQIResult<T> {
        const page = new CustomAboutPage(customAboutPages[aboutKey]);
        if (aboutKey === "newtab") {
          Object.defineProperty(page, "wrappedJSObject", {
            value: newTabRedirector,
          });
        }
        return page.QueryInterface(iid);
      },
    };

    const registrar = getComponentRegistrar();
    if (!registrar) {
      console.error("[NoranekoStartup] Failed to get nsIComponentRegistrar");
      continue;
    }
    registrar.registerFactory(
      Services.uuid.generateUUID(),
      `about:${aboutKey}`,
      `@mozilla.org/network/protocol/about;1?what=${aboutKey}`,
      AboutModuleFactory,
    );
  }
}

/**
 * The Floorp OS manager (~1100 lines, process spawning) only does work with
 * Floorp OS on. Import it then, or the first time the pref turns on. The
 * Hub's Floorp OS page reaches it through the NROSAutomotor actor.
 */
function setupBrowserOSComponents(): void {
  loadWhenAnyPrefOn([FLOORP_OS_ENABLED_PREF], prefPort, () => {
    ChromeUtils.importESModule(
      "resource://noraneko/modules/os-automotor/OSAutomotor-manager.sys.mjs",
    );
  });
}

function registerSsbCommandLineHandler(): void {
  executeOnce("register-ssb-command-line-handler", () => {
    const { SSBCommandLineHandler } = ChromeUtils.importESModule(
      "resource://noraneko/modules/pwa/SsbCommandLineHandler.sys.mjs",
    );
    const contractId = "@noraneko.org/commandlinehandler/general-start-ssb;1";
    const factory: nsIFactory = {
      createInstance<T extends nsIID>(iid: T): nsQIResult<T> {
        return new SSBCommandLineHandler().QueryInterface(iid);
      },
    };

    const registrar = getComponentRegistrar();
    if (!registrar) {
      console.error(
        "[NoranekoStartup] Failed to get nsIComponentRegistrar for SSB handler",
      );
      return;
    }
    registrar.registerFactory(
      Services.uuid.generateUUID(),
      "Floorp SSB command line handler",
      contractId,
      factory,
    );
    Services.catMan.addCategoryEntry(
      "command-line-handler",
      "m-floorp-ssb",
      contractId,
      false,
      true,
    );
  });
}

/**
 * Notification-area icon; closing the last window keeps Trome running.
 * Nothing loads before the first browser window has started up, and nothing
 * at all for a launch that opens no window.
 */
function initializeWindowsTray(): void {
  executeOnce("initialize-windows-tray", () => {
    const TRAY_URL = "resource://noraneko/modules/tray/WindowsTray.sys.mjs";
    const contractId = "@noraneko.org/commandlinehandler/tray;1";
    const registrar = getComponentRegistrar();
    if (!registrar) {
      console.error(
        "[NoranekoStartup] Failed to get nsIComponentRegistrar for the tray",
      );
      return;
    }
    registrar.registerFactory(
      Services.uuid.generateUUID(),
      "Trome tray command line handler",
      contractId,
      {
        createInstance<T extends nsIID>(iid: T): nsQIResult<T> {
          const handler = {
            QueryInterface: ChromeUtils.generateQI(["nsICommandLineHandler"]),
            helpInfo: "",
            handle(cmdLine: nsICommandLine): void {
              // Only a second launch can find a window hidden to the tray.
              if (
                cmdLine.state ===
                  (Ci.nsICommandLine.STATE_INITIAL_LAUNCH as number)
              ) {
                return;
              }
              const { TrayCommandLineHandler } = ChromeUtils.importESModule(
                TRAY_URL,
              );
              new TrayCommandLineHandler().handle(cmdLine);
            },
          };
          return handler.QueryInterface(iid) as nsQIResult<T>;
        },
      },
    );
    // Sorts before the browser's own handlers, which would open a window.
    Services.catMan.addCategoryEntry(
      "command-line-handler",
      "a-trome-tray",
      contractId,
      false,
      true,
    );
    const onFirstWindow = () => {
      Services.obs.removeObserver(
        onFirstWindow,
        "browser-delayed-startup-finished",
      );
      try {
        ChromeUtils.importESModule(TRAY_URL).WindowsTray.init();
      } catch (error) {
        console.error("[NoranekoStartup] Tray setup failed:", error);
      }
    };
    Services.obs.addObserver(onFirstWindow, "browser-delayed-startup-finished");
  });
}

async function initializeExperiments() {
  const { FloorpIPProtectionGate, applyFloorpIPProtectionPref } = ChromeUtils
    .importESModule(
      "resource://noraneko/modules/ipprotection/FloorpIPProtectionGate.sys.mjs",
    );
  if (
    !experimentsNeedStartup({
      enabled: Services.prefs.getBoolPref(
        EXPERIMENTS_ENABLED_PREF,
        EXPERIMENTS_ENABLED_DEFAULT,
      ),
      manifestOverride: Services.prefs.getStringPref(
        "floorp.experiments.manifestUrl",
        "",
      ) !== "",
      hasCachedAssignments: Services.prefs.prefHasUserValue(
        "floorp.experiments.assignments.v1",
      ) ||
        Services.prefs.getChildList("floorp.experiments.config.").some((
          name,
        ) => Services.prefs.prefHasUserValue(name)),
    })
  ) {
    // Opted out with nothing cached: Experiments.init() would only confirm
    // there is no assignment, so no experiment can enable IP Protection.
    applyFloorpIPProtectionPref(Services.prefs, false);
    return;
  }
  const { Experiments } = ChromeUtils.importESModule(
    "resource://noraneko/modules/experiments/Experiments.sys.mjs",
  );
  await Experiments.init();
  FloorpIPProtectionGate.apply(isFloorpIPProtectionUIReady);
}

(async () => {
  // With web apps off (Trome's default) there is no app to launch or replay.
  const webApps = webAppsEnabled();
  if (webApps) registerSsbCommandLineHandler();
  // macOS Web App ownership has a separate native lifecycle; do not replay
  // those windows until restart has been validated with the native shim.
  if (
    webApps && isMainBrowser &&
    ["WINNT", "Linux"].includes(Services.appinfo.OS)
  ) {
    try {
      const { SsbRestart } = ChromeUtils.importESModule(
        "resource://noraneko/modules/pwa/SsbRestart.sys.mjs",
      );
      SsbRestart.init();
    } catch (error) {
      console.error("[NoranekoStartup] PWA restart setup failed:", error);
    }
  }
  if (
    isMainBrowser && Services.appinfo.OS === "WINNT" &&
    !Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo).isHeadless
  ) {
    try {
      initializeWindowsTray();
    } catch (error) {
      console.error("[NoranekoStartup] Tray setup failed:", error);
    }
  }
  registerCustomAboutPages();
  initializeVersionInfo();
  await initializeExperiments();
  setupNoranekoNewTab();
  setupBrowserOSComponents();
})().catch(console.error);

/**
 * Firefox's language-detection worker (cld2, ~17 MB in the main process) is
 * only released after a detection of 1.5 MB of text or more, so in practice
 * it lives forever once Translations ran. With LARGE_STRING at 0 every
 * detection schedules the worker's release after its 10 s idle timeout, and
 * the next detection starts a new one. The module is small and creates no
 * worker on import; it is imported when the parent process is first idle.
 */
export function releaseLanguageDetectorWhenIdle(): void {
  try {
    const { workerManager } = ChromeUtils.importESModule(
      "moz-src:///toolkit/components/translations/LanguageDetector.sys.mjs",
    ) as { workerManager?: { LARGE_STRING?: number } };
    if (workerManager && typeof workerManager.LARGE_STRING === "number") {
      workerManager.LARGE_STRING = 0;
    }
  } catch (error) {
    console.error("[NoranekoStartup] LanguageDetector setup failed:", error);
  }
}

if (isMainBrowser) {
  Services.obs.addObserver(onFinalUIStartup, "final-ui-startup");
  ChromeUtils.idleDispatch(releaseLanguageDetectorWhenIdle);
}
