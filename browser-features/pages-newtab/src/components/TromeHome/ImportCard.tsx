// SPDX-License-Identifier: MPL-2.0

import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon, XIcon } from "lucide-react";
import {
  fetchImportStatus,
  openSyncSettings,
  saveImportCardState,
} from "./importBridge.ts";
import { shouldShowCard, singleBrowser } from "./importData.ts";
import type { ImportProfile } from "./types.ts";

/** The sheet (and its styles) load only when it opens. */
const ImportSheet = lazy(() => import("./ImportSheet.tsx"));

/** `about:home#import` (command palette, Settings) opens the sheet. */
export const IMPORT_HASH = "#import";

type Sheet = { profiles: ImportProfile[] } | null;

function whenIdle(run: () => void): () => void {
  const w = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(run, { timeout: 3000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = setTimeout(run, 200);
  return () => clearTimeout(id);
}

/**
 * "Bring your data over from Chrome": a slim card on Home while another
 * browser has profiles to import and the user has neither imported nor
 * hidden it. A finished or hidden card costs one pref read per Home.
 */
export function ImportCard() {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<ImportProfile[] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);

  const openSheet = useCallback(async () => {
    const status = await fetchImportStatus(true);
    setSheet({ profiles: status?.profiles ?? [] });
  }, []);

  useEffect(() => {
    let disposed = false;
    const fromHash = () => {
      if (location.hash !== IMPORT_HASH) return false;
      try {
        // about: URLs are not hierarchical: drop the hash from the full URL.
        history.replaceState(null, "", location.href.split("#")[0]);
      } catch {
        // Keeping the hash only reopens the sheet on reload.
      }
      void openSheet();
      return true;
    };
    globalThis.addEventListener("hashchange", fromHash);
    const cancel = fromHash() ? () => {} : whenIdle(async () => {
      const status = await fetchImportStatus(false);
      if (!disposed && shouldShowCard(status)) {
        setProfiles(status!.profiles);
      }
    });
    return () => {
      disposed = true;
      cancel();
      globalThis.removeEventListener("hashchange", fromHash);
    };
  }, [openSheet]);

  const dismiss = () => {
    setProfiles(null);
    void saveImportCardState("dismissed");
  };

  const closeSheet = (imported: boolean) => {
    setSheet(null);
    if (imported) setProfiles(null);
  };

  const browser = profiles ? singleBrowser(profiles) : null;

  return (
    <>
      {profiles && (
        <section
          className="trome-card trome-import-card w-full"
          aria-labelledby="trome-import-title"
          data-testid="trome-import-card"
        >
          <span className="trome-import-icon" aria-hidden="true">
            <DownloadIcon className="w-4 h-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="trome-import-title" className="trome-import-title">
              {browser
                ? t("home.import.card.title", { browser })
                : t("home.import.card.titleGeneric")}
            </h2>
            <p className="trome-muted text-[12px] truncate">
              {t("home.import.card.body", { count: profiles.length })}
            </p>
          </div>
          <div className="trome-import-actions">
            <button
              type="button"
              className="trome-card-link"
              onClick={openSyncSettings}
            >
              {t("home.import.card.sync")}
            </button>
            <button
              type="button"
              className="trome-import-primary"
              onClick={() => setSheet({ profiles })}
            >
              {t("home.import.card.open")}
            </button>
            <button
              type="button"
              className="trome-import-dismiss"
              aria-label={t("home.import.card.dismiss")}
              title={t("home.import.card.dismiss")}
              onClick={dismiss}
            >
              <XIcon className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}
      {sheet && (
        <Suspense fallback={null}>
          <ImportSheet profiles={sheet.profiles} onClose={closeSheet} />
        </Suspense>
      )}
    </>
  );
}
