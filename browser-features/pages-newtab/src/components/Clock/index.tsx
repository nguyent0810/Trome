import { useMinuteClock } from "@/hooks/useMinuteClock.ts";

/**
 * Clock of the Firefox-like layout. Minute precision, so it re-renders once
 * a minute and never while the page is hidden (no blinking colon: that
 * needed a 1 s timer in every preloaded New Tab).
 */
export function Clock() {
  const time = useMinuteClock();

  const hours = time.getHours().toString().padStart(2, "0");
  const minutes = time.getMinutes().toString().padStart(2, "0");

  return (
    <div className="bg-gray-800/50 backdrop-blur-sm rounded-lg shadow-sm p-3">
      <div className="flex items-center gap-3">
        <div className="text-2xl font-medium text-white tabular-nums tracking-wide">
          {hours}
          <span className="mx-0.5">:</span>
          {minutes}
        </div>
        <div className="flex flex-col text-right">
          <div className="text-sm font-medium text-gray-200">
            {time.toLocaleDateString(undefined, {
              weekday: "short",
            })}
          </div>
          <div className="text-xs text-gray-400">
            {time.toLocaleDateString(undefined, {
              month: "numeric",
              day: "numeric",
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
