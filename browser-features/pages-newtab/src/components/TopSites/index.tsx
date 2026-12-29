import { type MouseEvent, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SUGGESTED_SITES,
  getNewTabSettings,
  type NewTabSettings,
  type PinnedSite as PinnedSiteType,
  saveNewTabSettings,
} from "@/utils/dataManager.ts";
import { useTranslation } from "react-i18next";
import { callNRWithRetry } from "@/utils/nrRetry.ts";
import { TopSiteTile } from "./TopSiteTile.tsx";
import { PlusIcon } from "lucide-react";

export interface TopSite {
  url: string;
  title: string;
  label?: string;
  favicon?: string;
  smallFavicon?: string | null;
}

export type PinnedSite = PinnedSiteType;

declare global {
  interface Window {
    NRGetCurrentTopSites: (callback: (data: string) => void) => void;
  }
}

async function getTopSites(): Promise<TopSite[]> {
  try {
    const parsed = await callNRWithRetry<{ topsites?: TopSite[] | undefined }>(
      (cb) => (globalThis as unknown as Window).NRGetCurrentTopSites(cb),
      (sites) => JSON.parse(sites),
      {
        retries: 3,
        timeoutMs: 1200,
        delayMs: 300,
        shouldRetry: (res) => {
          const shouldRetry = !res || !Array.isArray(res.topsites);
          return shouldRetry;
        },
      },
    );

    const list = (parsed.topsites ?? []).map((site: TopSite) => ({
      ...site,
      title: site.title || site.label || site.url,
      smallFavicon: site.smallFavicon || "",
    }));

    return list;
  } catch {
    return [];
  }
}

function BlockModal({
  site,
  onConfirm,
  onCancel,
}: {
  site: TopSite | PinnedSite;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <dialog className="modal modal-open">
      <div className="modal-box">
        <h3 className="font-bold text-lg">
          {t("topSites.blockTitle", {
            title: site.title,
            defaultValue: `Block "${site.title}"?`,
          })}
        </h3>
        <p className="py-4">
          {t(
            "topSites.blockConfirm",
            "This site will be removed from your Top Sites and won't be suggested again. You can manage blocked sites in settings.",
          )}
        </p>
        <div className="modal-action">
          <button type="button" onClick={onConfirm} className="btn btn-primary">
            {t("topSites.block")}
          </button>
          <button type="button" onClick={onCancel} className="btn">
            {t("topSites.cancel")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function AddSiteModal({
  onAdd,
  onCancel,
}: {
  onAdd: (url: string, label: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    urlInputRef.current?.focus();
  }, []);

  const normalizeUrl = (raw: string): string | null => {
    let value = raw.trim();
    if (!value) return null;
    if (!/^https?:\/\//i.test(value)) {
      value = `https://${value}`;
    }
    try {
      const u = new URL(value);
      // 不要な末尾スラッシュを除去（ルートのみ維持）
      if (u.pathname !== "/") {
        u.pathname = u.pathname.replace(/\/+$/, "");
      }
      return u.href;
    } catch {
      return null;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setError(t("topSites.invalidUrl", { defaultValue: "Invalid URL" }));
      return;
    }
    onAdd(normalized, label.trim() || normalized);
  };

  return (
    <dialog className="modal modal-open">
      <div className="modal-box">
        <h3 className="font-bold text-lg mb-2">{t("topSites.addNewSite")}</h3>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="form-control">
            <label className="label">
              <span className="label-text">{t("topSites.url")}</span>
            </label>
            <input
              ref={urlInputRef}
              type="text"
              className="input input-bordered w-full"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>
          <div className="form-control">
            <label className="label">
              <span className="label-text">{t("topSites.label")}</span>
            </label>
            <input
              type="text"
              className="input input-bordered w-full"
              placeholder={t("topSites.labelPlaceholder", {
                defaultValue: "Website name",
              })}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          {error && <p className="text-error text-sm">{error}</p>}
          <div className="modal-action">
            <button type="button" className="btn" onClick={onCancel}>
              {t("topSites.cancel")}
            </button>
            <button type="submit" className="btn btn-primary">
              {t("topSites.add")}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

export function TopSites(
  { isFirefoxMode = false }: { isFirefoxMode?: boolean },
) {
  const { t } = useTranslation();
  const [sites, setSites] = useState<TopSite[]>([]);
  const [pinnedSites, setPinnedSites] = useState<PinnedSite[]>([]);
  const [blockedSites, setBlockedSites] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<
    {
      x: number;
      y: number;
      site: TopSite | PinnedSite;
    } | null
  >(null);
  const [siteToBlock, setSiteToBlock] = useState<TopSite | PinnedSite | null>(
    null,
  );
  const [showAddModal, setShowAddModal] = useState(false);

  const contextMenuRef = useRef<HTMLDivElement>(null);

  const loadSettings = async () => {
    const settings = await getNewTabSettings();
    setPinnedSites(settings.topSites.pinned);
    setBlockedSites(settings.topSites.blocked);

    const topSites = await getTopSites();

    const filteredSites = topSites.filter(
      (site) => {
        const isBlocked = settings.topSites.blocked.includes(site.url);
        const isPinned = settings.topSites.pinned.some((p) =>
          p.url === site.url
        );
        return !isBlocked && !isPinned;
      },
    );

    if (filteredSites.length <= 3) {
      const unblockedSuggestedSites = DEFAULT_SUGGESTED_SITES.filter(
        (site) => !settings.topSites.blocked.includes(site.url),
      );
      setSites(unblockedSuggestedSites);
    } else {
      setSites(filteredSites);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: globalThis.MouseEvent) => {
      if (
        contextMenuRef.current &&
        !contextMenuRef.current.contains(event.target as Node)
      ) {
        setContextMenu(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [contextMenuRef]);

  const handleContextMenu = (
    e: MouseEvent<HTMLAnchorElement>,
    site: TopSite | PinnedSite,
  ) => {
    e.preventDefault();
    setContextMenu({ x: e.pageX, y: e.pageY, site });
  };

  const handleSaveSettings = async (settings: Partial<NewTabSettings>) => {
    await saveNewTabSettings(settings);
    await loadSettings();
    setContextMenu(null);
  };

  const pinSite = async (site: TopSite | PinnedSite) => {
    const title = "title" in site && site.title ? site.title : site.url;
    const newPinnedSites = [...pinnedSites, { url: site.url, title }];
    await handleSaveSettings({
      topSites: { pinned: newPinnedSites, blocked: blockedSites },
    });
  };

  const addCustomSite = async (url: string, title: string) => {
    // 重複確認
    if (
      pinnedSites.some((p) => p.url === url) ||
      sites.some((s) => s.url === url) ||
      blockedSites.includes(url)
    ) {
      // 既に存在する場合はピン済み扱いとして閉じる
      setShowAddModal(false);
      return;
    }
    const newPinnedSites = [...pinnedSites, { url, title }];
    await handleSaveSettings({
      topSites: { pinned: newPinnedSites, blocked: blockedSites },
    });
    setShowAddModal(false);
  };

  const unpinSite = async (site: PinnedSite) => {
    const newPinnedSites = pinnedSites.filter((p) => p.url !== site.url);
    await handleSaveSettings({
      topSites: { pinned: newPinnedSites, blocked: blockedSites },
    });
  };

  const handleBlockRequest = (site: TopSite | PinnedSite) => {
    setSiteToBlock(site);
    setContextMenu(null);
  };

  const confirmBlockSite = async () => {
    if (!siteToBlock) return;
    const newBlockedSites = [...blockedSites, siteToBlock.url];
    let newPinnedSites = pinnedSites;
    if (isPinned(siteToBlock)) {
      newPinnedSites = pinnedSites.filter((p) => p.url !== siteToBlock.url);
    }
    await handleSaveSettings({
      topSites: { pinned: newPinnedSites, blocked: newBlockedSites },
    });
    setSiteToBlock(null);
  };

  const cancelBlockSite = () => {
    setSiteToBlock(null);
  };

  const isPinned = (site: TopSite | PinnedSite) => {
    return pinnedSites.some((p) => p.url === site.url);
  };

  return (
    <>
      {siteToBlock && (
        <BlockModal
          site={siteToBlock}
          onConfirm={confirmBlockSite}
          onCancel={cancelBlockSite}
        />
      )}
      {showAddModal && (
        <AddSiteModal
          onAdd={addCustomSite}
          onCancel={() => setShowAddModal(false)}
        />
      )}
      <section
        className={isFirefoxMode ? "trome-surface p-4 inline-block" : "w-full"}
        aria-labelledby="trome-topsites"
      >
        <h2
          id="trome-topsites"
          className={isFirefoxMode
            ? "text-sm font-semibold px-1 mb-2"
            : "sr-only"}
        >
          {t("topSites.title")}
        </h2>
        <div className={isFirefoxMode ? "flex flex-wrap gap-1" : "trome-quick"}>
          {pinnedSites.map((site) => (
            <TopSiteTile
              key={site.url}
              site={site}
              isPinned
              isFirefoxMode={isFirefoxMode}
              onContextMenu={handleContextMenu}
            />
          ))}
          {sites.map((site) => (
            <TopSiteTile
              key={site.url}
              site={site}
              isPinned={false}
              isFirefoxMode={isFirefoxMode}
              onContextMenu={handleContextMenu}
            />
          ))}
          {/* Add new site tile */}
          {isFirefoxMode
            ? (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="trome-tile group flex flex-col items-center gap-1.5 px-1 py-2 w-20 trome-muted"
                title={t("topSites.addSite")}
              >
                <div className="trome-icon flex items-center justify-center w-12 h-12 border-dashed">
                  <span className="text-2xl leading-none">＋</span>
                </div>
                <span className="text-xs text-center leading-tight max-w-full truncate">
                  {t("topSites.addSite")}
                </span>
              </button>
            )
            : (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="trome-quick-tile trome-quick-add trome-muted"
                title={t("topSites.addSite")}
              >
                <PlusIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t("topSites.addSite")}</span>
              </button>
            )}
        </div>
      </section>
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="absolute z-10 bg-base-200 rounded-md shadow-lg"
          style={{
            top: `${contextMenu.y}px`,
            left: `${contextMenu.x}px`,
          }}
        >
          <ul className="menu p-2">
            {isPinned(contextMenu.site)
              ? (
                <li onClick={() => unpinSite(contextMenu.site as PinnedSite)}>
                  <a>{t("topSites.unpin")}</a>
                </li>
              )
              : (
                <li onClick={() => pinSite(contextMenu.site)}>
                  <a>{t("topSites.pin")}</a>
                </li>
              )}
            <li onClick={() => handleBlockRequest(contextMenu.site)}>
              <a>{t("topSites.block")}</a>
            </li>
          </ul>
        </div>
      )}
    </>
  );
}
