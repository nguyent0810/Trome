import {
  ChakraProvider,
  createSystem,
  defaultConfig,
  defineConfig,
} from "@chakra-ui/react";
import type { PropsWithChildren } from "react";
import { StandardControlsContext } from "./control-theme.ts";

// Keep Chakra's recipes and semantic tokens without resetting adjacent legacy UI.
const system = createSystem(
  { ...defaultConfig, preflight: false, globalCss: {} },
  defineConfig({
    theme: {
      tokens: {
        fonts: {
          body: { value: "var(--floorp-font)" },
          heading: { value: "var(--floorp-font)" },
        },
        radii: {
          l1: { value: "6px" },
          l2: { value: "var(--trome-radius-field)" },
          l3: { value: "var(--trome-radius-box)" },
        },
      },
      // Trome accent palette. Values live in tokens.css so light/dark follow
      // the page theme; components select it with colorPalette="trome".
      semanticTokens: {
        colors: {
          trome: {
            solid: { value: "var(--floorp-brand)" },
            contrast: { value: "#fff" },
            fg: { value: "var(--floorp-action)" },
            muted: { value: "var(--trome-tint-strong)" },
            subtle: { value: "var(--trome-tint)" },
            emphasized: { value: "var(--trome-tint-strong)" },
            focusRing: { value: "var(--floorp-focus)" },
            border: { value: "var(--floorp-brand)" },
          },
        },
      },
    },
  }),
);

export function StandardUIProvider({ children }: PropsWithChildren) {
  return (
    <ChakraProvider value={system}>
      <StandardControlsContext.Provider value>
        {children}
      </StandardControlsContext.Provider>
    </ChakraProvider>
  );
}
