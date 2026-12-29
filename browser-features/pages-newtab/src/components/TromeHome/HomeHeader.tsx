import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { greetingPeriod, msUntilNextMinute } from "./greeting.ts";
import type { HomeHeaderProps } from "./types.ts";

/** Current time, re-rendered once a minute (and on returning to the tab). */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = new Date();
      setNow(current);
      clearTimeout(timer);
      timer = setTimeout(tick, msUntilNextMinute(current));
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return now;
}

/**
 * Greeting by time of day, big clock and date. `children` render in a slot
 * right under the date (reserved for the lunar date widget).
 */
export function HomeHeader({ children }: HomeHeaderProps) {
  const { t, i18n } = useTranslation();
  const now = useMinuteClock();
  const locale = i18n.language || undefined;

  const time = now.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const date = now.toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <header className="trome-hero flex flex-col items-center text-center select-none">
      <p className="text-lg font-medium trome-muted">
        {t(`home.greeting.${greetingPeriod(now.getHours())}`)}
      </p>
      <time
        className="trome-clock text-7xl font-semibold tabular-nums tracking-tight leading-none mt-2"
        dateTime={now.toISOString()}
      >
        {time}
      </time>
      <p className="text-base trome-muted mt-3 first-letter:uppercase">
        {date}
      </p>
      <div className="trome-hero-extra mt-2">{children}</div>
    </header>
  );
}
