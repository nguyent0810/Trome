/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What focus mode muted, so leaving it unmutes only that. A panel's browser
 * is handled once per focus session; a panel the user mutes or unmutes by
 * hand meanwhile is forgotten, so their choice outlives focus mode.
 * Browsers are held weakly: a panel unloaded during focus mode must not keep
 * its (embedded window's) browser alive.
 */
export class FocusMuteLedger<Browser extends object> {
  private seen = new WeakSet<Browser>();
  private muted = new Map<string, WeakRef<Browser>>();

  /** First sight of `browser` in this session: true means "mute it now". */
  observe(panelId: string, browser: Browser, isMuted: boolean): boolean {
    if (this.seen.has(browser)) return false;
    this.seen.add(browser);
    if (isMuted) return false;
    this.muted.set(panelId, new WeakRef(browser));
    return true;
  }

  /** The user changed this panel's sound themselves. */
  forget(panelId: string): void {
    this.muted.delete(panelId);
  }

  /**
   * One panel is no longer quiet (allowed through focus mode, or its own
   * mute ended): the browser to unmute, if it is still held. The panel is
   * muted again the next time it is observed. Pass its `current` browser
   * so a hand-made choice (see forget) also ends with this quiet spell.
   */
  release(panelId: string, current?: Browser): Browser | null {
    const browser = this.muted.get(panelId)?.deref() ?? null;
    this.muted.delete(panelId);
    if (browser) this.seen.delete(browser);
    if (current) this.seen.delete(current);
    return browser;
  }

  /** Panels whose browser is held muted. */
  heldPanelIds(): string[] {
    return [...this.muted.keys()];
  }

  /** End the session: what to unmute, and a clean slate for the next one. */
  takeRestorable(): [string, Browser][] {
    const entries: [string, Browser][] = [];
    for (const [id, ref] of this.muted) {
      const browser = ref.deref();
      if (browser) entries.push([id, browser]);
    }
    this.muted.clear();
    this.seen = new WeakSet();
    return entries;
  }
}
