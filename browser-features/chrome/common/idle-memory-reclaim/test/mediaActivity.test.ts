// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  anyAudioPlaying,
  anyWebRtcActive,
  isMediaActive,
} from "../media-activity.ts";
import type { MediaActivityWindow } from "../types.ts";
import { assertEquals, runTests } from "../../../test/utils/test_harness.ts";

function tab(playing: boolean): Element {
  const element = document.createElement("div");
  if (playing) element.setAttribute("soundplaying", "true");
  return element;
}

/** A browser window with these tabs and these embedded web panels. */
function browserWindow(
  tabs: Element[],
  panels: MediaActivityWindow[] = [],
): MediaActivityWindow {
  const hosts = panels.map((panelWindow) => {
    const host = document.createElement("div");
    Object.defineProperty(host, "contentWindow", { value: panelWindow });
    return host;
  });
  return {
    gBrowser: { tabs },
    document: {
      querySelectorAll:
        ((selector: string) =>
          selector === ".sidebar-panel-browser"
            ? hosts
            : []) as unknown as Document["querySelectorAll"],
    },
  };
}

const panelWindow = (playing: boolean): MediaActivityWindow => ({
  gBrowser: { tabs: [tab(playing)] },
  document: null,
});

function testAudioInTabs(): void {
  assertEquals(
    anyAudioPlaying([browserWindow([tab(false), tab(false)])]),
    false,
    "silent tabs",
  );
  assertEquals(
    anyAudioPlaying([
      browserWindow([tab(false)]),
      browserWindow([tab(false), tab(true)]),
    ]),
    true,
    "a tab playing in any window",
  );
}

function testAudioInWebPanels(): void {
  assertEquals(
    anyAudioPlaying([browserWindow([tab(false)], [panelWindow(false)])]),
    false,
    "silent web panel",
  );
  assertEquals(
    anyAudioPlaying([
      browserWindow([tab(false)], [panelWindow(false), panelWindow(true)]),
    ]),
    true,
    "a web panel playing (a call in Messenger, music in YouTube)",
  );
  assertEquals(
    anyAudioPlaying([
      browserWindow([], [{ gBrowser: null, document: null }]),
      { gBrowser: null, document: null },
    ]),
    false,
    "windows and panels still loading count as silent",
  );
}

function testWebRtc(): void {
  const streams = (count: number) => ({
    getActiveStreams: () => new Array(count).fill({}),
  });
  assertEquals(anyWebRtcActive(streams(0)), false, "no stream");
  assertEquals(anyWebRtcActive(streams(1)), true, "a camera or microphone");
  assertEquals(anyWebRtcActive(null), false, "webrtcUI not loaded");
  assertEquals(
    anyWebRtcActive({
      getActiveStreams: () => {
        throw new Error("broken");
      },
    }),
    true,
    "an unreadable state is treated as a live call",
  );
}

function testWholeBrowser(): void {
  const quiet = { getActiveStreams: () => [] };
  const call = { getActiveStreams: () => [{}] };
  assertEquals(
    isMediaActive([browserWindow([tab(false)])], () => quiet),
    false,
    "nothing plays",
  );
  assertEquals(
    isMediaActive([browserWindow([tab(false)])], () => call),
    true,
    "a call without sound yet",
  );
  assertEquals(
    isMediaActive([browserWindow([tab(true)])], () => quiet),
    true,
    "music",
  );
  // The real browser under test plays nothing.
  assertEquals(isMediaActive(), false, "the test browser is silent");
}

export async function runAllTests(): Promise<void> {
  await runTests("mediaActivity.test.ts", [
    { name: "audio in tabs", fn: testAudioInTabs },
    { name: "audio in web panels", fn: testAudioInWebPanels },
    { name: "WebRTC streams", fn: testWebRtc },
    { name: "audio or WebRTC anywhere", fn: testWholeBrowser },
  ]);
}
