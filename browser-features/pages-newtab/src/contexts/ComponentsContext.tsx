import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { getNewTabSettings, saveNewTabSettings } from "../utils/dataManager.ts";

interface ComponentsState {
  topSites: boolean;
  clock: boolean;
  searchBar: boolean;
  /** "Waiting for you" card: apps with unread messages. */
  socialApps: boolean;
  /** The older grid of every rail app (off by default). */
  appGrid: boolean;
  /** "Continue" card: recent tabs and tab groups. */
  continueCard: boolean;
  /** Lunar date after the solar date under the Trome Home clock. */
  lunarDate: boolean;
  firefoxLayout: boolean;
}

interface ComponentsContextType {
  components: ComponentsState;
  toggleComponent: (key: keyof ComponentsState) => Promise<void>;
}

const ComponentsContext = createContext<ComponentsContextType | null>(null);

export function ComponentsProvider(
  { children }: { children: React.ReactNode },
) {
  const [components, setComponents] = useState<ComponentsState>({
    topSites: true,
    clock: true,
    searchBar: true,
    socialApps: true,
    appGrid: false,
    continueCard: true,
    lunarDate: true,
    firefoxLayout: false,
  });
  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const settings = await getNewTabSettings();
        const newComponents = {
          ...components,
          ...settings.components,
        };
        setComponents(newComponents);
      } catch (e) {
        console.error(
          "[ComponentsContext] Failed to load component settings:",
          e,
        );
      } finally {
        setIsInitialized(true);
      }
    };
    loadSettings();
  }, []);

  const toggleComponent = useCallback(async (key: keyof ComponentsState) => {
    try {
      const settings = await getNewTabSettings();
      const newComponents = {
        ...settings.components,
        [key]: !settings.components[key as keyof typeof settings.components],
      };

      await saveNewTabSettings({
        ...settings,
        components: newComponents,
      });

      setComponents(newComponents as ComponentsState);
    } catch (e) {
      console.error(`Failed to toggle ${key}:`, e);
    }
  }, []);

  if (!isInitialized) {
    return null;
  }

  return (
    <ComponentsContext.Provider value={{ components, toggleComponent }}>
      {children}
    </ComponentsContext.Provider>
  );
}

export function useComponents() {
  const context = useContext(ComponentsContext);
  if (!context) {
    throw new Error("useComponents must be used within a ComponentsProvider");
  }
  return context;
}
