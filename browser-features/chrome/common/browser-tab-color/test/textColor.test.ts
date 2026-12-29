// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertApprox,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";
import { relativeLuminance, textColorOn } from "../text-color.ts";

export async function runAllTests(): Promise<void> {
  await runTests("textColor.test.ts", [
    {
      name: "relative luminance follows WCAG 2 (same values as chroma-js)",
      fn() {
        assertApprox(
          relativeLuminance({ r: 255, g: 255, b: 255 }),
          1,
          1e-9,
          "white",
        );
        assertApprox(relativeLuminance({ r: 0, g: 0, b: 0 }), 0, 1e-9, "black");
        assertApprox(
          relativeLuminance({ r: 128, g: 128, b: 128 }),
          0.2159,
          1e-4,
          "mid gray",
        );
        assertApprox(
          relativeLuminance({ r: 255, g: 0, b: 0 }),
          0.2126,
          1e-4,
          "red",
        );
        assertApprox(
          relativeLuminance({ r: 24, g: 119, b: 242 }),
          0.1980,
          1e-3,
          "Facebook blue",
        );
      },
    },
    {
      name: "dark theme colors get white text, light ones black",
      fn() {
        assertEquals(
          textColorOn({ r: 24, g: 119, b: 242 }),
          "white",
          "#1877f2",
        );
        assertEquals(textColorOn({ r: 32, g: 33, b: 36 }), "white", "#202124");
        assertEquals(
          textColorOn({ r: 255, g: 255, b: 255 }),
          "black",
          "#ffffff",
        );
        assertEquals(
          textColorOn({ r: 255, g: 235, b: 59 }),
          "black",
          "#ffeb3b",
        );
      },
    },
  ]);
}
