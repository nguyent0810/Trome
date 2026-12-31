// SPDX-License-Identifier: MPL-2.0

/**
 * Bundle budget for the browser-chrome bundle (bridge/loader-features/_dist).
 *
 * Every chrome window, and every nested web-panel window, evaluates core.js
 * plus the feature chunks it loads, so bytes here are paid per window. The
 * budget fails when:
 *   - core.js grows past its cap,
 *   - the largest chrome feature chunk (anything outside external/) grows past
 *     its cap,
 *   - a locale other than the eager ones (vi-VN, en-US) is reachable from
 *     core.js through static imports,
 *   - a CSS string literal larger than the CSS cap is shipped in a chunk.
 *
 * Run after a production build:
 *   deno task check:bundle-budget            # defaults to bridge/loader-features/_dist
 *   deno task check:bundle-budget <distDir>
 * The production build (tools/src/builder.ts) runs it automatically.
 */

import * as path from "@std/path";
import * as posix from "@std/path/posix";

export interface BundleBudget {
  /** core.js, the entry evaluated by every chrome window. */
  coreMaxBytes: number;
  /** Largest chunk under assets/js that is not a third-party external/. */
  featureChunkMaxBytes: number;
  /** One CSS string literal in any chunk. */
  cssLiteralMaxBytes: number;
  /** Locales allowed in core.js's static import closure. */
  eagerLocales: readonly string[];
}

export const TROME_BUNDLE_BUDGET: BundleBudget = {
  // 131 KB after lazy locales (was 962 KB with 36 eager locales).
  coreMaxBytes: 256 * 1024,
  // Largest today is the workspaces chunk (~424 KB); designs was 2.28 MB
  // when it carried the raw Lepton sheets.
  featureChunkMaxBytes: 512 * 1024,
  // leptonChrome.css is 1.7 MB; the largest inline sheet left is chrome-extras
  // icon-menu (~106 KB), which is only emitted for Lepton-style menu icons.
  cssLiteralMaxBytes: 128 * 1024,
  eagerLocales: ["vi-VN", "en-US"],
};

/** Relative specifiers of static `import`/`export ... from` statements. */
export function staticImports(code: string): string[] {
  const out: string[] = [];
  const re =
    /(?:^|[\n;])\s*(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']/g;
  for (const m of code.matchAll(re)) out.push(m[1]);
  return out;
}

/** Files reachable from `entry` through static imports (entry included). */
export function staticClosure(
  entry: string,
  read: (file: string) => string | null,
): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    const code = read(file);
    if (code === null) continue;
    seen.add(file);
    for (const spec of staticImports(code)) {
      if (!spec.startsWith(".")) continue;
      stack.push(posix.join(posix.dirname(file), spec));
    }
  }
  return [...seen];
}

function stringLeaves(value: unknown, out: string[]): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") {
    for (const v of Object.values(value)) stringLeaves(v, out);
  }
  return out;
}

/**
 * For each non-eager locale, a few translated strings that no eager locale
 * contains. Finding one in core.js's closure means that locale is bundled
 * eagerly again.
 */
export function localeMarkers(
  jsonByLocale: Record<string, unknown>,
  eagerLocales: readonly string[],
  perLocale = 3,
): Record<string, string[]> {
  const eagerStrings = new Set(
    eagerLocales.flatMap((l) => stringLeaves(jsonByLocale[l], [])),
  );
  const markers: Record<string, string[]> = {};
  for (const [locale, json] of Object.entries(jsonByLocale)) {
    if (eagerLocales.includes(locale)) continue;
    const candidates = [...new Set(stringLeaves(json, []))]
      .filter((s) =>
        s.length >= 8 && !eagerStrings.has(s) && !/["\\\n\r{}]/.test(s)
      )
      .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
    // A locale that only repeats English adds nothing worth guarding.
    if (candidates.length) markers[locale] = candidates.slice(0, perLocale);
  }
  return markers;
}

/**
 * CSS-looking string literals longer than `maxBytes`, whatever the quoting:
 * `"…"`, `'…'` or a template literal, on its own line or inside minified
 * code.
 */
export function largeCssLiterals(code: string, maxBytes: number): number[] {
  const sizes: number[] = [];
  if (code.length <= maxBytes) return sizes;
  const literal =
    /(?:^|[=:(,;?]|\breturn|\bdefault)\s*(["'`])((?:[^\\"'`]|\\[\s\S]|(?!\1)["'`])*)\1/g;
  for (const m of code.matchAll(literal)) {
    const s = m[2];
    if (s.length <= maxBytes) continue;
    if (s.trimStart().startsWith("<")) continue; // SVG / markup, not CSS
    if (s.includes("{") && s.includes("}") && /:[^:;{}]+;/.test(s)) {
      sizes.push(s.length);
    }
  }
  return sizes;
}

export interface ChunkFile {
  /** Posix path relative to the dist root, e.g. "assets/js/index7.js". */
  file: string;
  bytes: number;
  /** chrome feature that contributes most modules (from the source map). */
  feature?: string;
}

export interface BudgetResult {
  violations: string[];
  coreBytes: number;
  largestFeatureChunk: ChunkFile | null;
  coreClosure: string[];
}

export interface DistView {
  files: ChunkFile[];
  read(file: string): string | null;
}

export function checkBundleBudget(
  dist: DistView,
  markers: Record<string, string[]>,
  budget: BundleBudget = TROME_BUNDLE_BUDGET,
): BudgetResult {
  const violations: string[] = [];
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

  const core = dist.files.find((f) => f.file === "core.js");
  if (!core) {
    return {
      violations: ["core.js not found: run a production build first"],
      coreBytes: 0,
      largestFeatureChunk: null,
      coreClosure: [],
    };
  }
  if (core.bytes > budget.coreMaxBytes) {
    violations.push(
      `core.js is ${kb(core.bytes)}, over its ${kb(budget.coreMaxBytes)} cap`,
    );
  }

  const featureChunks = dist.files
    .filter((f) =>
      f.file.startsWith("assets/js/") &&
      !f.file.startsWith("assets/js/external/")
    )
    .sort((a, b) => b.bytes - a.bytes);
  const largest = featureChunks[0] ?? null;
  if (largest && largest.bytes > budget.featureChunkMaxBytes) {
    violations.push(
      `${largest.file} (${largest.feature ?? "?"}) is ${
        kb(largest.bytes)
      }, over the ${kb(budget.featureChunkMaxBytes)} feature-chunk cap`,
    );
  }

  const closure = staticClosure("core.js", dist.read);
  for (const file of closure) {
    const code = dist.read(file) ?? "";
    for (const [locale, strings] of Object.entries(markers)) {
      const hit = strings.find((s) => code.includes(s));
      if (hit) {
        violations.push(
          `locale ${locale} is bundled eagerly: ${file} (static import of core.js) contains "${hit}"`,
        );
      }
    }
  }

  for (const f of dist.files) {
    for (
      const size of largeCssLiterals(
        dist.read(f.file) ?? "",
        budget.cssLiteralMaxBytes,
      )
    ) {
      violations.push(
        `${f.file} (${f.feature ?? "?"}) ships a ${
          kb(size)
        } CSS string literal, over the ${
          kb(budget.cssLiteralMaxBytes)
        } cap; load it as a chrome:// sheet instead`,
      );
    }
  }

  return {
    violations,
    coreBytes: core.bytes,
    largestFeatureChunk: largest,
    coreClosure: closure,
  };
}

/** The chrome feature most of a chunk's modules come from. */
export function featureFromSources(sources: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const s of sources) {
    const m = /\/(?:chrome|link-features-chrome)\/(common|static)\/([\w-]+)\//
      .exec(s.replaceAll("\\", "/"));
    if (m) counts.set(m[2], (counts.get(m[2]) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [k, v] of counts) if (!best || v > counts.get(best)!) best = k;
  return best;
}

export function readDist(distDir: string): DistView {
  const files: ChunkFile[] = [];
  const walk = (dir: string) => {
    for (const e of Deno.readDirSync(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory) walk(full);
      else if (e.name.endsWith(".js")) {
        const rel = path.relative(distDir, full).replaceAll("\\", "/");
        let feature: string | undefined;
        try {
          const map = JSON.parse(Deno.readTextFileSync(`${full}.map`));
          feature = featureFromSources(map.sources ?? []);
        } catch { /* no source map */ }
        files.push({ file: rel, bytes: Deno.statSync(full).size, feature });
      }
    }
  };
  walk(distDir);
  const cache = new Map<string, string | null>();
  return {
    files,
    read(file) {
      if (!cache.has(file)) {
        try {
          cache.set(file, Deno.readTextFileSync(path.join(distDir, file)));
        } catch {
          cache.set(file, null);
        }
      }
      return cache.get(file)!;
    },
  };
}

export function readLocaleJson(i18nDir: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const e of Deno.readDirSync(i18nDir)) {
    if (!e.isDirectory) continue;
    try {
      out[e.name] = JSON.parse(
        Deno.readTextFileSync(
          path.join(i18nDir, e.name, "browser-chrome.json"),
        ),
      );
    } catch { /* not a locale directory */ }
  }
  return out;
}

const ROOT = path.resolve(
  path.dirname(path.fromFileUrl(import.meta.url)),
  "../..",
);

/** Check a dist directory; returns the process exit code. */
export function runBundleBudget(
  distDir = path.join(ROOT, "bridge/loader-features/_dist"),
  log: (line: string) => void = console.log,
): number {
  const markers = localeMarkers(
    readLocaleJson(path.join(ROOT, "i18n")),
    TROME_BUNDLE_BUDGET.eagerLocales,
  );
  const result = checkBundleBudget(readDist(distDir), markers);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  log(
    `[bundle-budget] core.js ${kb(result.coreBytes)} (cap ${
      kb(TROME_BUNDLE_BUDGET.coreMaxBytes)
    })`,
  );
  if (result.largestFeatureChunk) {
    const c = result.largestFeatureChunk;
    log(
      `[bundle-budget] largest feature chunk ${c.file} (${c.feature ?? "?"}) ${
        kb(c.bytes)
      } (cap ${kb(TROME_BUNDLE_BUDGET.featureChunkMaxBytes)})`,
    );
  }
  log(
    `[bundle-budget] core.js static closure: ${result.coreClosure.length} files, checked against ${
      Object.keys(markers).length
    } lazy locales`,
  );
  for (const v of result.violations) log(`[bundle-budget] FAIL ${v}`);
  if (!result.violations.length) log("[bundle-budget] OK");
  return result.violations.length ? 1 : 0;
}

if (import.meta.main) {
  Deno.exit(
    runBundleBudget(Deno.args[0] ? path.resolve(Deno.args[0]) : undefined),
  );
}
