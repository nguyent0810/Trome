import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/globals.css";
import App from "@/App.tsx";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@/components/theme-provider.tsx";
import { I18nProvider } from "@/lib/i18n/I18nProvider.tsx";
import { FloorpUIProvider } from "../../../libs/ui/provider.tsx";
import { installExternalLinkHandler } from "../../../libs/ui/open-external.ts";
import { initialSettingsRoute } from "@/lib/initial-route.ts";

installExternalLinkHandler();

const getInitialEntry = () => initialSettingsRoute(globalThis.location.hash);

globalThis.addEventListener("hashchange", () => {
  if (document.documentElement.dataset.isRouteChanged === "true") {
    document.documentElement.dataset.isRouteChanged = "false";
    return;
  }

  const hash = globalThis.location.hash.slice(1);
  if (hash && hash.startsWith("/")) {
    globalThis.location.reload();
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FloorpUIProvider>
      <ThemeProvider defaultTheme="system">
        <I18nProvider>
          <MemoryRouter initialEntries={[getInitialEntry()]}>
            <App />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>
    </FloorpUIProvider>
  </StrictMode>,
);
