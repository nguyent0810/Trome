// SPDX-License-Identifier: MPL-2.0

import {
  getSelectableCommands,
  isEnabled,
  setSelectableCommands,
} from "./config.ts";
import { CommandPaletteController } from "./controller.ts";
import {
  getPaletteCommands,
  isAppCommand,
  isTabCommand,
} from "./command-registry.ts";
import { createRootHMR } from "@nora/solid-xul";
import {
  createEffect,
  createRoot,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js";
import { gestureActions } from "../mouse-gesture/utils/gestures.ts";
import type { CommandPaletteWindow } from "./types.ts";
import {
  isPageToolCommand,
  pageToolCatalogue,
} from "./page-tools/window-api.ts";

export const COMMAND_PALETTE_TOGGLE_EVENT = "floorp-command-palette-toggle";

// Keyboard shortcut controllers can execute an action registered in another
// window's realm. Route the request to the target instead of capturing a service.
function requestPaletteToggle(win: Window): void {
  if (win.closed) return;
  win.dispatchEvent(new Event(COMMAND_PALETTE_TOGGLE_EVENT));
}

/** Each browser window owns the service and controller loaded in its realm. */
export class CommandPaletteService {
  private readonly controller = createSignal<CommandPaletteController>();
  private disposed = true;
  private disposeRoot: (() => void) | null = null;
  /** The settings catalogue was refreshed in this window. */
  private selectableCached = false;
  private selectableIdle: number | null = null;

  constructor(private readonly targetWindow: CommandPaletteWindow = window) {
    // A delayed feature import may finish after its browser window has closed.
    if (targetWindow.closed) return;
    this.disposed = false;
    this.registerAction();
    // Building the catalogue costs ~12 ms (gesture labels, keywords), so it
    // waits for the first palette open. A profile that never cached it gets
    // it once the window is idle, for the settings page's command picker.
    if (getSelectableCommands().length === 0) this.scheduleSelectableCache();

    this.disposeRoot = createRoot((dispose) => {
      // This listener belongs to the service, not a replaceable controller.
      // Preference toggles therefore never add another unload closure.
      targetWindow.addEventListener("unload", dispose, { once: true });
      targetWindow.addEventListener(
        COMMAND_PALETTE_TOGGLE_EVENT,
        this.handleToggleRequest,
      );
      onCleanup(() => {
        this.disposed = true;
        targetWindow.removeEventListener("unload", dispose);
        targetWindow.removeEventListener(
          COMMAND_PALETTE_TOGGLE_EVENT,
          this.handleToggleRequest,
        );
        this.cancelSelectableCache();
        this.detachFromWindow(targetWindow);
      });

      createEffect(() => {
        const enabled = isEnabled();
        untrack(() => {
          if (enabled) this.attachToWindow(targetWindow);
          else this.detachFromWindow(targetWindow);
        });
      });
      return dispose;
    });

    // The enclosing createRootHMR also owns this service's subscriptions.
    onCleanup(() => this.destroy());
  }

  private registerAction(): void {
    gestureActions.registerAction({
      name: "floorp-toggle-command-palette",
      fn: requestPaletteToggle,
    });
  }

  private handleToggleRequest = (): void => {
    if (this.disposed || this.targetWindow.closed || !isEnabled()) return;
    this.getController(this.targetWindow)?.togglePalette();
    // The open just built the catalogue; refresh the settings copy after it.
    this.scheduleSelectableCache();
  };

  private scheduleSelectableCache(): void {
    if (this.selectableCached || this.selectableIdle !== null) return;
    const win = this.targetWindow;
    // Every browser window has idle callbacks; a stand-in window may not.
    if (win.closed || typeof win.requestIdleCallback !== "function") return;
    this.selectableIdle = win.requestIdleCallback(() => {
      this.selectableIdle = null;
      if (this.disposed || win.closed) return;
      this.selectableCached = true;
      this.cacheSelectableCommands();
    }, { timeout: 10_000 });
  }

  private cancelSelectableCache(): void {
    if (this.selectableIdle === null) return;
    try {
      this.targetWindow.cancelIdleCallback(this.selectableIdle);
    } catch {
      // The window is already gone.
    }
    this.selectableIdle = null;
  }

  /**
   * Cache the win-independent command catalogue (gesture + step commands;
   * tab commands are excluded because they depend on live window state and
   * are unsuitable for @prefix shortcut binding) into the
   * `floorp.commandPalette.selectableCommands` pref. The settings page reads
   * this (read-only) to populate its shortcut command picker.
   *
   * Runs once per window, idle after the first palette open (or after
   * startup when nothing was ever cached). Labels reflect the i18n locale
   * at cache time; the next palette open in a new window refreshes them.
   */
  private cacheSelectableCommands(): void {
    try {
      const allCommands = getPaletteCommands(this.targetWindow);
      const selectable = [
        ...allCommands.filter((c) =>
          !isTabCommand(c.id) && !isAppCommand(c.id) &&
          !isPageToolCommand(c.id)
        ),
        ...pageToolCatalogue(),
      ].map((c) => ({ id: c.id, label: c.label, category: c.category }));
      setSelectableCommands(selectable);
    } catch (e) {
      console.error(
        "[command-palette] Failed to cache selectable commands",
        e,
      );
    }
  }

  public attachToWindow(win: Window): void {
    if (
      this.disposed || win !== this.targetWindow || win.closed ||
      this.controller[0]() || !isEnabled()
    ) return;

    this.controller[1](new CommandPaletteController(win));
    // Diagnostic only: another realm cannot reserve or own this window.
    this.targetWindow.__commandPaletteControllerAttached = true;
  }

  public getController(win: Window): CommandPaletteController | undefined {
    return win === this.targetWindow ? this.controller[0]() : undefined;
  }

  public detachFromWindow(win: Window): void {
    if (win !== this.targetWindow) return;
    const controller = this.controller[0]();
    if (!controller) return;
    this.controller[1](undefined);
    try {
      controller.destroy();
    } finally {
      delete this.targetWindow.__commandPaletteControllerAttached;
    }
  }

  public destroy(): void {
    this.disposeRoot?.();
    this.disposeRoot = null;
  }
}

function createCommandPaletteService() {
  return new CommandPaletteService();
}

export const commandPaletteService = createRootHMR(
  createCommandPaletteService,
  import.meta.hot,
);
