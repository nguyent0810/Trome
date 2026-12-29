// SPDX-License-Identifier: MPL-2.0

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useComponents } from "@/contexts/ComponentsContext.tsx";
import { lunarDate } from "@/lib/lunar/lunar.ts";
import {
  formatLunarEn,
  formatLunarVi,
  lunarDayKey,
  lunarMarker,
} from "@/lib/lunar/format.ts";

/**
 * Date under the Trome Home clock, e.g.
 * "Thứ Ba, 29/12 · 21 tháng 11 năm Bính Ngọ", with the lunar part in jade
 * and "Mùng 1" / "Rằm" called out on those days.
 *
 * Reuses the header's minute clock: text is only recomputed when the local
 * day (or language) changes, so there is no timer of its own.
 */
export function HomeDateLine({ now }: { now: Date }) {
  const { t, i18n } = useTranslation();
  const { components } = useComponents();
  const locale = i18n.language || undefined;
  const showLunar = components.lunarDate !== false;
  const dayKey = lunarDayKey(now);

  const { solar, lunar, marker } = useMemo(() => {
    const vi = locale?.startsWith("vi") ?? false;
    const solar = now.toLocaleDateString(locale, {
      weekday: "long",
      day: "numeric",
      month: vi ? "numeric" : "short",
    });
    if (!showLunar) return { solar, lunar: null, marker: null };
    const l = lunarDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
    return {
      solar,
      lunar: vi ? formatLunarVi(l) : formatLunarEn(l),
      marker: lunarMarker(l),
    };
    // `now` changes every minute; the text only depends on its day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey, locale, showLunar]);

  return (
    <>
      {solar}
      {lunar && (
        <>
          {" · "}
          <span className="trome-lunar">
            {t("home.lunar", { date: lunar })}
          </span>
        </>
      )}
      {marker && (
        <>
          {" · "}
          <span className="trome-lunar-marker">
            {t(`home.lunarMarker.${marker}`)}
          </span>
        </>
      )}
    </>
  );
}
