import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { applyPrivacyWrites, getPrivacyLevel } from "./dataManager.ts";
import { pendingPrivacyWrites } from "./privacy-level.ts";
import type {
  CurrentPrivacyLevel,
  PrivacyLevel,
  SetupPrivacyState,
} from "./types.ts";

const SetupPrivacyContext = createContext<SetupPrivacyState | null>(null);

/** Holds the Privacy step's draft until setup is completed on Finish. */
export function SetupPrivacyProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<CurrentPrivacyLevel | null>(null);
  const [draft, setDraft] = useState<PrivacyLevel | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    getPrivacyLevel().then((value) => {
      if (active) setCurrent(value);
    }).catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const apply = useCallback(async () => {
    if (current === null) return draft === null;
    const writes = pendingPrivacyWrites(current, draft);
    if (!writes) return true;
    setError(false);
    try {
      await applyPrivacyWrites(writes);
      setCurrent(writes.category);
      return true;
    } catch (error) {
      console.error("[Welcome] Could not save privacy level", error);
      setError(true);
      return false;
    }
  }, [current, draft]);

  return (
    <SetupPrivacyContext.Provider
      value={{
        level: draft ?? current,
        ready: current !== null,
        error,
        choose: setDraft,
        apply,
      }}
    >
      {children}
    </SetupPrivacyContext.Provider>
  );
}

export function useSetupPrivacy(): SetupPrivacyState {
  const context = useContext(SetupPrivacyContext);
  if (!context) throw new Error("Missing SetupPrivacyProvider");
  return context;
}
