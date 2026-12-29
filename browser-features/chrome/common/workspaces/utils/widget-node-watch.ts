// SPDX-License-Identifier: MPL-2.0

const { CustomizableUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
);

/**
 * Calls `onChange` whenever the toolbar widget `widgetId` may have been
 * created, moved or rebuilt in `doc` (widget creation, DOM moves, toolbar
 * registration, end of customization). Event-driven replacement for polling
 * `getElementById` on a timer. Returns a function that stops watching.
 */
export function watchWidgetNode(
  doc: Document,
  widgetId: string,
  onChange: () => void,
): () => void {
  const notify = () => {
    try {
      onChange();
    } catch (error) {
      console.error(`[widget-node-watch] ${widgetId} callback failed:`, error);
    }
  };
  const listener = {
    onWidgetAfterCreation(id: string) {
      if (id === widgetId) notify();
    },
    onWidgetAfterDOMChange(node: Element) {
      if (node?.id === widgetId && node.ownerDocument === doc) notify();
    },
    onAreaNodeRegistered(_area: string, container: Element) {
      if (container?.ownerDocument === doc) notify();
    },
    onCustomizeEnd(win: Window) {
      if (win?.document === doc) notify();
    },
  };
  CustomizableUI.addListener(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    CustomizableUI.removeListener(listener);
  };
}
