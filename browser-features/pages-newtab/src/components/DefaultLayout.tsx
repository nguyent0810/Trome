import { TopSites } from "./TopSites/index.tsx";
import { HomeHeader } from "./TromeHome/HomeHeader.tsx";
import { HomeSearch } from "./TromeHome/HomeSearch.tsx";
import { SocialApps } from "./SocialApps/index.tsx";
import { useComponents } from "@/contexts/ComponentsContext.tsx";
import { useBackground } from "@/contexts/BackgroundContext.tsx";

/** Trome Home: greeting and clock, search, social apps, quick links. */
export function DefaultLayout() {
  const { components } = useComponents();
  const { type: backgroundType } = useBackground();
  const onImage = backgroundType !== "none";

  return (
    <main
      className={`trome-home w-full min-h-screen flex flex-col items-center px-6 pt-[12vh] pb-24 ${
        onImage ? "trome-on-image" : ""
      }`}
    >
      <div className="w-full max-w-3xl flex flex-col items-center gap-8">
        {components.clock && <HomeHeader />}
        {components.searchBar && (
          <div className="w-full max-w-2xl">
            <HomeSearch />
          </div>
        )}
        {components.socialApps && <SocialApps />}
        {components.topSites && (
          <div className="w-full">
            <TopSites />
          </div>
        )}
      </div>
    </main>
  );
}
