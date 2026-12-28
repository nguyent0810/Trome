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

  return (
    <button
      type="button"
      onClick={focusUrlBar}
      className="trome-search trome-surface w-full h-14 flex items-center gap-3 px-4 text-left cursor-text"
    >
      <span
        className="flex items-center justify-center w-8 h-8 rounded-full text-white shrink-0"
        style={{ background: "var(--trome-accent-strong)" }}
        aria-hidden="true"
      >
        <Search size={16} strokeWidth={2.5} />
      </span>
      <span className="flex-1 text-base trome-muted truncate">
        {t("searchBar.searchOrEnterUrl")}
      </span>
    </button>
  );
}
