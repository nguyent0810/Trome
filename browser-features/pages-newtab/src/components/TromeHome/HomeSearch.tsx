import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";

declare global {
  var NRFocusUrlBar: (() => void) | undefined;
}

/**
 * Big search box. Searching happens in the address bar (one engine, one
 * history), so this hands focus over instead of running its own search.
 */
export function HomeSearch() {
  const { t } = useTranslation();

  const focusUrlBar = () => globalThis.NRFocusUrlBar?.();
  // Command palette default: F2 on macOS, Alt+K elsewhere (keyboard-shortcut
  // defaults.ts). A user-changed shortcut is not reflected here.
  const paletteKey = /Mac/i.test(navigator.platform) ? "F2" : "Alt+K";

  return (
    <>
      <button
        type="button"
        onClick={focusUrlBar}
        className="trome-search trome-surface w-full h-14 flex items-center gap-3 px-4 text-left cursor-text"
      >
        <span
          className="trome-search-icon flex items-center justify-center w-8 h-8 rounded-full shrink-0"
          aria-hidden="true"
        >
          <Search size={16} strokeWidth={2.5} />
        </span>
        <span className="flex-1 text-base trome-muted truncate">
          {t("searchBar.searchOrEnterUrl")}
        </span>
      </button>
      <p className="trome-palette-hint mt-2 text-center text-sm trome-muted select-none">
        {t("home.paletteHint", { key: paletteKey })}
      </p>
    </>
  );
}
