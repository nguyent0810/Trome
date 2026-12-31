import { TopSites } from "./TopSites/index.tsx";
import { HomeHeader } from "./TromeHome/HomeHeader.tsx";
import { HomeSearch } from "./TromeHome/HomeSearch.tsx";
import { ContinueCard } from "./TromeHome/ContinueCard.tsx";
import { ImportCard } from "./TromeHome/ImportCard.tsx";
import { SocialApps } from "./SocialApps/index.tsx";
import { WaitingCard } from "./SocialApps/WaitingCard.tsx";
import { useSocialApps } from "./SocialApps/useSocialApps.ts";
import { useComponents } from "@/contexts/ComponentsContext.tsx";
import { useBackground } from "@/contexts/BackgroundContext.tsx";

/**
 * Trome Home: greeting, clock and date, search, the "Waiting for you" and
 * "Continue" cards, the "bring your data over" card while it is useful, then
 * a row of quick links.
 */
export function DefaultLayout() {
  const { components } = useComponents();
  const { type: backgroundType } = useBackground();
  const onImage = backgroundType !== "none";
  const showWaiting = components.socialApps !== false;
  const showGrid = components.appGrid === true;
  const showContinue = components.continueCard !== false;

  // One rail poller for the card and the optional grid; none when both
  // are off.
  const social = useSocialApps(showWaiting || showGrid);
  const waitingView = social.available && showWaiting ? social : null;

  return (
    <main
      className={`trome-home w-full min-h-screen flex flex-col items-center px-6 pt-[12vh] pb-24 ${
        onImage ? "trome-on-image" : ""
      }`}
    >
      <div className="w-full max-w-[52rem] flex flex-col items-center gap-6">
        {components.clock && <HomeHeader />}
        {components.searchBar && (
          <div className="w-full max-w-2xl">
            <HomeSearch />
          </div>
        )}
        {(waitingView || showContinue) && (
          <div className="trome-cards w-full">
            {waitingView && <WaitingCard view={waitingView} />}
            {showContinue && <ContinueCard />}
          </div>
        )}
        <ImportCard />
        {showGrid && <SocialApps view={social} />}
        {components.topSites && (
          <div className="w-full">
            <TopSites />
          </div>
        )}
      </div>
    </main>
  );
}
