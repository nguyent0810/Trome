// SPDX-License-Identifier: MPL-2.0
/**
 * Compare every en-US string file with its vi-VN counterpart.
 *
 *   deno run --allow-read tools/scripts/check-vi-locale.ts [--untranslated]
 *
 * Reports keys missing in vi-VN, keys only in vi-VN, and placeholder
 * ({{name}}) mismatches. With --untranslated, also lists vi-VN values that
 * are identical to English (often brand names, but worth a look).
 * Exits 1 when keys are missing or placeholders differ.
 *
 * Plurals: Vietnamese has only the "other" form, so a missing `x_one` is
 * fine when `x_other` exists.
 */

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

const PAIRS: Array<[string, string]> = [
  ["i18n/en-US/browser-chrome.json", "i18n/vi-VN/browser-chrome.json"],
  ["i18n/en-US/default.json", "i18n/vi-VN/default.json"],
];

for await (const dir of Deno.readDir("browser-features")) {
  if (!dir.isDirectory || !dir.name.startsWith("pages-")) continue;
  const base = `browser-features/${dir.name}/src/lib/i18n/locales`;
  try {
    await Deno.stat(`${base}/en-US.json`);
    PAIRS.push([`${base}/en-US.json`, `${base}/vi-VN.json`]);
  } catch {
    // page without its own strings
  }
}

function flatten(obj: Json, prefix = "", out = new Map<string, string>()) {
  if (obj && typeof obj === "object") {
    // Arrays flatten by index, e.g. "setupV5.pages.0.title".
    for (const [k, v] of Object.entries(obj)) {
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
  } else {
    out.set(prefix, String(obj));
  }
  return out;
}

const placeholders = (s: string) =>
  [...s.matchAll(/\{\{\s*([\w.-]+)[^}]*\}\}/g)].map((m) => m[1]).sort()
    .join(",");

const showUntranslated = Deno.args.includes("--untranslated");
let problems = 0;

for (const [enPath, viPath] of PAIRS) {
  const en = flatten(JSON.parse(await Deno.readTextFile(enPath)));
  let vi: Map<string, string>;
  try {
    vi = flatten(JSON.parse(await Deno.readTextFile(viPath)));
  } catch {
    console.log(`\n${viPath}: MISSING FILE`);
    problems++;
    continue;
  }
  const missing: string[] = [];
  const mismatched: string[] = [];
  const same: string[] = [];
  for (const [key, value] of en) {
    const viValue = vi.get(key);
    if (viValue === undefined) {
      const pluralOther = key.replace(/_(one|two|few|many|zero)$/, "_other");
      if (pluralOther !== key && vi.has(pluralOther)) continue;
      missing.push(key);
      continue;
    }
    if (placeholders(value) !== placeholders(viValue)) {
      mismatched.push(
        `${key}: en {${placeholders(value)}} vi {${placeholders(viValue)}}`,
      );
    }
    if (showUntranslated && value === viValue && /[a-z]{3}/i.test(value)) {
      same.push(`${key} = ${JSON.stringify(value)}`);
    }
  }
  const extra = [...vi.keys()].filter((k) =>
    !en.has(k) &&
    !(k.endsWith("_other") && en.has(k.replace(/_other$/, "_one")))
  );
  problems += missing.length + mismatched.length;
  console.log(
    `\n${viPath}: ${en.size} en keys, ${missing.length} missing, ${extra.length} extra, ${mismatched.length} placeholder mismatches`,
  );
  for (const k of missing) console.log(`  missing  ${k}`);
  for (const k of mismatched) console.log(`  {{}}     ${k}`);
  for (const k of extra) console.log(`  extra    ${k}`);
  for (const k of same) console.log(`  same     ${k}`);
}

if (problems > 0) {
  console.log(`\n${problems} problem(s).`);
  Deno.exit(1);
}
console.log("\nvi-VN is complete.");
