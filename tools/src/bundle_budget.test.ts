// SPDX-License-Identifier: MPL-2.0

import { assert, assertEquals } from "@std/assert";
import {
  type BundleBudget,
  checkBundleBudget,
  type ChunkFile,
  type DistView,
  featureFromSources,
  largeCssLiterals,
  localeMarkers,
  readDist,
  runBundleBudget,
  staticClosure,
  staticImports,
} from "./bundle_budget.ts";

const BUDGET: BundleBudget = {
  coreMaxBytes: 1000,
  featureChunkMaxBytes: 2000,
  cssLiteralMaxBytes: 100,
  eagerLocales: ["vi-VN", "en-US"],
};

function dist(
  files: Record<string, string>,
  sizes: Record<string, number> = {},
): DistView {
  const list: ChunkFile[] = Object.keys(files).map((file) => ({
    file,
    bytes: sizes[file] ?? files[file].length,
    feature: file.includes("index7") ? "designs" : undefined,
  }));
  return { files: list, read: (f) => files[f] ?? null };
}

Deno.test("finds static imports but not dynamic ones", () => {
  const code = [
    `import { a as b } from './assets/js/external/solid-js.js';`,
    `import './assets/js/side-effect.js';`,
    `export { x } from "./assets/js/re-export.js";`,
    `const lazy = () => import('./assets/js/browser-chrome14.js');`,
    `__vitePreload(() => import('./assets/js/index7.js'), []);`,
  ].join("\n");
  assertEquals(staticImports(code), [
    "./assets/js/external/solid-js.js",
    "./assets/js/side-effect.js",
    "./assets/js/re-export.js",
  ]);
});

Deno.test("static closure follows relative imports from each chunk's directory", () => {
  const files: Record<string, string> = {
    "core.js":
      `import './assets/js/a.js';\nconst l = () => import('./assets/js/lazy.js');`,
    "assets/js/a.js": `import { x } from './b.js';`,
    "assets/js/b.js": `export const x = 1;`,
    "assets/js/lazy.js": `export default {};`,
  };
  assertEquals(
    staticClosure("core.js", (f) => files[f] ?? null).sort(),
    ["assets/js/a.js", "assets/js/b.js", "core.js"],
  );
});

Deno.test("locale markers are strings no eager locale has", () => {
  const markers = localeMarkers({
    "en-US": { a: "Open in split view", b: "Workspaces" },
    "vi-VN": { a: "Mở trong chế độ chia đôi", b: "Không gian" },
    "ja-JP": { a: "分割ビューで開く準備", b: "Workspaces", c: "短い" },
    "en-GB": { a: "Open in split view" },
  }, ["vi-VN", "en-US"]);
  assertEquals(markers["ja-JP"], ["分割ビューで開く準備"]);
  assertEquals(
    markers["en-GB"],
    undefined,
    "identical to en-US: nothing to guard",
  );
  assertEquals(markers["vi-VN"], undefined);
});

Deno.test("CSS literals over the cap are found; SVG and small CSS are not", () => {
  const big = "a{color:red;}".repeat(20);
  const code = [
    `const leptonChromeStylesRaw = "${big}";`,
    `const svg = "<svg>${"x".repeat(300)}</svg>";`,
    `const small = "b{color:blue;}";`,
  ].join("\n");
  assertEquals(largeCssLiterals(code, 100), [big.length]);
});

Deno.test("CSS literals are found whatever the quoting or minification", () => {
  const css = '@namespace xul url("x");a{color:red;content:"`";}'.repeat(10);
  const single = css.replaceAll("'", "\\'");
  const cases = [
    `var a='${single}';`,
    `const b=\`${css.replaceAll("`", "\\`")}\`;`,
    `function f(){return"x"}const c=${JSON.stringify(css)},d=()=>1;`,
    `export default ${JSON.stringify(css)};`,
  ];
  for (const code of cases) {
    assertEquals(largeCssLiterals(code, 100).length, 1, code.slice(0, 40));
  }
  // Minified code that merely has many braces and colons is not a literal.
  const js = "function g(a){return{a:1,b:a?2:3};}".repeat(20);
  assertEquals(largeCssLiterals(js, 100), []);
});

Deno.test("a lean bundle passes", () => {
  const result = checkBundleBudget(
    dist({
      "core.js":
        `import './assets/js/external/i18next.js';\nconst vi = "Không gian";`,
      "assets/js/external/i18next.js": "x".repeat(5000),
      "assets/js/index7.js": "x".repeat(500),
      "assets/js/browser-chrome14.js": `export default "分割ビューで開く準備";`,
    }),
    { "ja-JP": ["分割ビューで開く準備"] },
    BUDGET,
  );
  assertEquals(result.violations, []);
  assertEquals(result.largestFeatureChunk?.file, "assets/js/index7.js");
});

Deno.test("an oversized core, feature chunk, eager locale and CSS literal all fail", () => {
  const big = "a{color:red;}".repeat(20);
  const result = checkBundleBudget(
    dist({
      "core.js": `import './assets/js/locales.js';\n${"x".repeat(1200)}`,
      "assets/js/locales.js": `export const ja = "分割ビューで開く準備";`,
      "assets/js/index7.js": `const leptonChromeStylesRaw = "${big}";\n${
        "x".repeat(2500)
      }`,
    }),
    { "ja-JP": ["分割ビューで開く準備"] },
    BUDGET,
  );
  const text = result.violations.join("\n");
  assert(text.includes("core.js is"), text);
  assert(text.includes("index7.js (designs) is"), text);
  assert(
    text.includes("locale ja-JP is bundled eagerly: assets/js/locales.js"),
    text,
  );
  assert(text.includes("CSS string literal"), text);
  assertEquals(result.violations.length, 4);
});

Deno.test("a missing build is a failure, not a pass", () => {
  const result = checkBundleBudget(dist({}), {}, BUDGET);
  assertEquals(result.violations.length, 1);
  assert(result.violations[0].includes("core.js not found"));
});

Deno.test("chunks are attributed to the chrome feature most of their modules come from", () => {
  assertEquals(
    featureFromSources([
      "../../../link-features-chrome/common/workspaces/utils/type.ts",
      "../../../link-features-chrome/common/workspaces/data/data.ts",
      "../../../../../browser-features/modules/common/container-label.ts",
      "../../../link-features-chrome/common/designs/utils/css.ts",
    ]),
    "workspaces",
  );
  assertEquals(
    featureFromSources(["../../node_modules/x/index.js"]),
    undefined,
  );
});

Deno.test("the CLI fails on a directory without a build", () => {
  const empty = Deno.makeTempDirSync({ prefix: "bundle-budget-" });
  try {
    const lines: string[] = [];
    assertEquals(runBundleBudget(empty, (l) => lines.push(l)), 1);
    assertEquals(readDist(empty).files.length, 0);
    assert(lines.some((l) => l.includes("core.js not found")));
  } finally {
    Deno.removeSync(empty, { recursive: true });
  }
});
