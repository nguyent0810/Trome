import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useMinuteClock } from "@/hooks/useMinuteClock.ts";
import { greetingPeriod } from "./greeting.ts";
import { HomeDateLine } from "./HomeDateLine.tsx";
import type { HomeHeaderProps } from "./types.ts";

/**
 * Greeting by time of day, big clock and date. `children` render in a slot
 * right under the date (reserved for the lunar date widget).
 *
 * The clock re-renders once a minute and only while the page is visible;
 * the greeting is translated again only when its period or the language
 * changes.
 */
export function HomeHeader({ children }: HomeHeaderProps) {
  const { t, i18n } = useTranslation();
  const now = useMinuteClock();
  const locale = i18n.language || undefined;
  const period = greetingPeriod(now.getHours());
  const greeting = useMemo(() => t(`home.greeting.${period}`), [
    t,
    period,
    locale,
  ]);

  const time = now.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <header className="trome-hero flex flex-col items-center text-center select-none">
      <p className="text-lg font-medium trome-muted">{greeting}</p>
      <time
        className="trome-clock text-7xl font-semibold tabular-nums tracking-tight leading-none mt-2"
        dateTime={now.toISOString()}
      >
        {time}
      </time>
      <p className="text-base trome-muted mt-3 first-letter:uppercase">
        <HomeDateLine now={now} />
      </p>
      <div className="trome-hero-extra mt-2">{children}</div>
    </header>
  );
}
